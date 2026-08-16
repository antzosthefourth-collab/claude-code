-- Budget HQ — schema recovered from the live Supabase project (ref ubfjikrjvdbiuatlpqsh)
-- on 2026-08-16, by introspecting the running database.
--
-- The original supabase/migrations/0001_init.sql was lost with the previous
-- session's container. This file is a faithful reconstruction of the CURRENT
-- live schema, which already includes the two follow-up migrations:
--   20260816154613  harden_rpc_grants
--   20260816160620  fix_join_code_generation
--
-- Applying this to a FRESH project reproduces the live database. Do NOT run it
-- against ubfjikrjvdbiuatlpqsh — the schema is already there.

-- ---------------------------------------------------------------- tables

create table if not exists households (
  id            uuid primary key default gen_random_uuid(),
  name          text   not null,
  join_code     text   not null unique,
  buffer_cents  bigint not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists household_members (
  household_id uuid not null references households(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  joined_at    timestamptz not null default now(),
  primary key (household_id, user_id)
);

-- kind: 'income' | 'expense'    class: 'fixed' | 'variable' | 'flexible' | 'discretionary'
-- Gig income = kind 'income' AND class 'variable'. That pair is what the gap math keys on.
create table if not exists categories (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name         text not null,
  kind         text not null default 'expense',
  class        text not null default 'flexible',
  grp          text not null default 'Everyday',
  archived     boolean not null default false,
  sort         integer not null default 0
);
create index if not exists categories_household_id_idx on categories (household_id);

-- Holds recurring bills AND fixed income streams, split by `kind`.
-- All cadences normalize to monthly in the app via perMonth().
create table if not exists commitments (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  category_id  uuid references categories(id) on delete set null,
  label        text not null,
  kind         text not null default 'expense',
  amount_cents bigint not null default 0,
  cadence      text not null default 'monthly',
  due_day      integer,
  status       text not null default 'active',
  source       text not null default 'manual',
  note         text not null default '',
  sort         integer not null default 0
);
create index if not exists commitments_household_id_status_idx on commitments (household_id, status);

-- Sign convention: negative = money out, positive = money in.
create table if not exists transactions (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  category_id  uuid references categories(id) on delete set null,
  occurred_on  date   not null default current_date,
  amount_cents bigint not null,
  payee        text not null default '',
  note         text not null default '',
  import_key   text,
  batch_id     uuid,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists transactions_household_id_occurred_on_idx
  on transactions (household_id, occurred_on desc);

-- This partial unique index is what makes re-importing an overlapping bank
-- statement a no-op. import_key = date|cents|normalized-payee|occurrence.
create unique index if not exists transactions_dedupe
  on transactions (household_id, import_key) where import_key is not null;

-- `match` = first 3 normalized words of a payee. Written on every Review tap.
create table if not exists rules (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  match        text not null,
  category_id  uuid not null references categories(id) on delete cascade,
  hits         integer not null default 1,
  unique (household_id, match)
);

create table if not exists import_batches (
  id             uuid primary key default gen_random_uuid(),
  household_id   uuid not null references households(id) on delete cascade,
  filename       text not null default '',
  row_count      integer not null default 0,
  inserted_count integer not null default 0,
  skipped_count  integer not null default 0,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now()
);

-- ------------------------------------------------------------------- RLS
-- my_households() is security definer specifically to avoid RLS recursion on
-- household_members. Never write a policy on that table that selects from itself.

create or replace function my_households()
returns setof uuid
language sql stable security definer set search_path = public
as $$ select household_id from household_members where user_id = auth.uid() $$;

alter table households        enable row level security;
alter table household_members enable row level security;
alter table categories        enable row level security;
alter table commitments       enable row level security;
alter table transactions      enable row level security;
alter table rules             enable row level security;
alter table import_batches    enable row level security;

create policy hh_rw on households for all
  using (id in (select my_households())) with check (id in (select my_households()));

create policy hm_rw on household_members for all
  using (household_id in (select my_households())) with check (user_id = auth.uid());

create policy categories_rw on categories for all
  using (household_id in (select my_households())) with check (household_id in (select my_households()));

create policy commitments_rw on commitments for all
  using (household_id in (select my_households())) with check (household_id in (select my_households()));

create policy transactions_rw on transactions for all
  using (household_id in (select my_households())) with check (household_id in (select my_households()));

create policy rules_rw on rules for all
  using (household_id in (select my_households())) with check (household_id in (select my_households()));

create policy import_batches_rw on import_batches for all
  using (household_id in (select my_households())) with check (household_id in (select my_households()));

-- ------------------------------------------------------------------ RPCs

-- NOTE: pgcrypto lives in Supabase's `extensions` schema and these functions pin
-- search_path = public, so gen_random_bytes() is UNREACHABLE here. The join code
-- uses gen_random_uuid() (Postgres core) with collision retry instead. Any new
-- security definer function you add is subject to the same constraint.
create or replace function bootstrap_household(p_name text, p_display text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare hh uuid; code text; tries int := 0;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;

  loop
    code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    exit when not exists (select 1 from households where join_code = code);
    tries := tries + 1;
    if tries > 20 then raise exception 'could not allocate a join code'; end if;
  end loop;

  insert into households (name, join_code, buffer_cents) values (p_name, code, 25000) returning id into hh;
  insert into household_members (household_id, user_id, display_name) values (hh, auth.uid(), p_display);

  insert into categories (household_id, name, kind, class, grp, sort) values
    (hh,'Paycheck','income','fixed','Income',0),
    (hh,'Gig income','income','variable','Income',1),
    (hh,'Other income','income','variable','Income',2),
    (hh,'Mortgage','expense','fixed','Must pay',10),
    (hh,'Car payment','expense','fixed','Must pay',11),
    (hh,'Car insurance','expense','fixed','Must pay',12),
    (hh,'Electricity','expense','fixed','Must pay',13),
    (hh,'Water','expense','fixed','Must pay',14),
    (hh,'Internet','expense','fixed','Must pay',15),
    (hh,'Phone','expense','fixed','Must pay',16),
    (hh,'TV / streaming','expense','fixed','Must pay',17),
    (hh,'Other subscriptions','expense','fixed','Must pay',18),
    (hh,'Groceries','expense','fixed','Must pay',19),
    (hh,'Gas','expense','fixed','Must pay',20),
    (hh,'Household','expense','flexible','Living',30),
    (hh,'Kids','expense','flexible','Living',31),
    (hh,'Baby','expense','flexible','Living',32),
    (hh,'Pets','expense','flexible','Living',33),
    (hh,'Medical','expense','flexible','Living',34),
    (hh,'Eating out','expense','discretionary','Flexible',40),
    (hh,'Shopping','expense','discretionary','Flexible',41),
    (hh,'Fun','expense','discretionary','Flexible',42),
    (hh,'Travel','expense','discretionary','Flexible',43),
    (hh,'Gifts','expense','discretionary','Flexible',44),
    (hh,'Savings transfer','expense','flexible','Flexible',45),
    (hh,'Uncategorized','expense','flexible','Flexible',99);
  return hh;
end $$;

create or replace function join_household(p_code text, p_display text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare hh uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select id into hh from households where join_code = upper(trim(p_code));
  if hh is null then raise exception 'That code did not match a household.'; end if;
  insert into household_members (household_id, user_id, display_name)
    values (hh, auth.uid(), p_display)
    on conflict (household_id, user_id) do update set display_name = excluded.display_name;
  return hh;
end $$;

-- Anon must not be able to call these directly (verified: anon RPC -> permission denied).
revoke all on function bootstrap_household(text, text) from public, anon;
revoke all on function join_household(text, text)      from public, anon;
grant execute on function bootstrap_household(text, text) to authenticated;
grant execute on function join_household(text, text)      to authenticated;
