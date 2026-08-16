# Budget HQ

A two-person household budget app. Phone-first PWA, shared data, weekly bank-statement CSV import (no bank API, by choice).

The home screen answers one question: **how much does gig work have to cover this month?** — monthly obligations minus fixed income, with gig earnings measured from actual transactions rather than assumed.

Stack: Next.js 14 (App Router) · Supabase (Postgres, RLS, email-OTP auth) · Tailwind. Deploy target Vercel.

---

## ⚠️ One thing blocks sign-in

**Supabase Dashboard → Authentication** (cannot be done via API or MCP — dashboard only):

- **Providers → Email**: enabled, **"Confirm email" OFF**
- **Emails → Magic Link template**: the body must contain `{{ .Token }}`

The stock template only has `{{ .ConfirmationURL }}`. This app calls `signInWithOtp` and then `verifyOtp` with a 6-digit code — if the template isn't changed, users receive a link while the UI waits for six digits that never arrive.

A minimal body that works:

```
Your Budget HQ code is {{ .Token }}
```

---

## Running it

```bash
npm install
npm run dev     # http://localhost:3000
npm test        # 35 logic tests
npm run build
```

Environment comes from `.env.local` (dev, gitignored) and `.env.production` (committed). The publishable key is public by design — it identifies the project, it does not grant access. RLS is the actual protection.

## Supabase — already live, do not re-provision

```
Project ref : ubfjikrjvdbiuatlpqsh
Region      : us-east-1
URL         : https://ubfjikrjvdbiuatlpqsh.supabase.co
```

`supabase/migrations/0001_init.sql` is **already applied**. It is kept as source of truth and reflects the live schema including two follow-up fixes (`harden_rpc_grants`, `fix_join_code_generation`). Only run it against a fresh project.

Verified by live test (inside a transaction, rolled back): household creation seeds 26 categories, join code is 6 chars, a second member joining by code sees the same data, a signed-in non-member sees `0 / 0 / 0`, a wrong join code is rejected, a duplicate `import_key` is blocked by the unique index, anonymous HTTP to `/rest/v1/categories` returns 401, and an anonymous RPC call returns permission denied.

---

## Gotchas — don't rediscover these

**`gen_random_bytes` is unreachable.** pgcrypto lives in Supabase's `extensions` schema, and the RPCs pin `search_path = public`. The original join-code generator failed at runtime on the *first* sign-in. It now uses `gen_random_uuid()` (Postgres core) with collision retry. This applies to any new `security definer` function you add.

**RLS recursion on `household_members`.** Broken with a `security definer` helper, `my_households()`. Do not write a policy on that table that selects from itself.

**The dedupe index is partial** — `unique (household_id, import_key) where import_key is not null`. Postgres cannot infer a partial index for `ON CONFLICT`, and PostgREST gives you no way to supply the index predicate, so `upsert(..., onConflict: 'household_id,import_key')` will fail. The import flow instead reads existing keys for the file's date range and filters client-side before a plain insert. The unique index still backstops it.

**Vercel MCP `deploy_to_vercel` silently fails on large payloads.** ~60KB of inline files returned "No approval received" with no prompt shown; a 45-byte probe deployed instantly. Not an auth problem — use git-linked deploys for this repo.

**Commit your work.** An earlier build of this app was lost entirely because the repo was never initialized and the session's container was reclaimed. Only the Supabase project survived, which is why `0001_init.sql` here was reconstructed by introspecting the live database.

---

## Architecture worth knowing before editing

- **Money is integer cents everywhere.** No floats.
- **Sign convention:** negative = out, positive = in. Consistent across transactions, imports, and commitments.
- **`import_key`** = `date|cents|normalized-payee|occurrence`, unique per household. This is what makes re-importing an overlapping statement a no-op. The `occurrence` suffix keeps two genuinely identical purchases on the same day from collapsing into one. Any future bank-sync job just needs to write rows with this field; dedupe, rules, and every downstream view work unchanged.
- **`commitments`** holds both recurring bills *and* fixed income streams, distinguished by `kind`. All cadences normalize to monthly via `perMonth()`, which derives from occurrences-per-year — so weekly is 52/12, not 4.
- **Gig income is measured, not declared.** Only categories with `kind='income'` and `class='variable'` count toward the gap. Salary goes in `commitments`; gig income arrives as transactions.
- **Rules** match the first 3 normalized words of a payee — specific enough that `AMZN Mktp` and `AMZN Prime` don't collide. Written on every Review tap.
- **Subscription detection** requires 3+ distinct months *and* amount stability within 15%. This deliberately excludes frequent-but-variable spend like groceries and gas.

### Files

```
src/lib/money.ts        formatting, parsing, cadence normalization
src/lib/csv.ts          CSV parser, column guessing, dedupe fingerprint
src/lib/analysis.ts     gap, month totals, subscription detection, cut opportunities
src/lib/store.tsx       single context provider, loads 18 months of data
src/lib/supabase.ts     browser client
src/lib/types.ts        row types
src/components/Shell    auth gate + onboarding + nav
src/app/page.tsx        home: the gap, runway strip, must-pays, spend
src/app/import          CSV upload → column map → preview → chunked insert
src/app/review          one-transaction-at-a-time queue, teaches rules
src/app/trends          cut list / subscriptions / 6-month history
src/app/setup           bills, income, buffer, join code
scripts/make-icons.js   regenerates the PWA icons
tests/logic.test.ts     35 tests over the pure logic
```

---

## First-run data order

1. **Setup → Must pay**: mortgage, car, insurance, electricity, water, internet, phone, TV, groceries, gas. Enter real cadences — yearly and weekly normalize automatically.
2. **Setup → Fixed income**: salary only.
3. **Setup → Unexpected spending**: defaults to $250/mo.
4. **Import** 3+ months of statements if the bank allows. Subscription detection needs three months.
5. **Trends → Subscriptions**: the "what are these even" answer. Promote the real ones to must-pays.

## Both phones

Safari → Share → Add to Home Screen. Chrome on iOS cannot install PWAs.

One person taps **Start fresh**, creates the household, and reads the join code from Setup. The other signs in with their own email and taps **Join with a code**.

---

## Not built yet

- Scenario planner ("if we cut $400 and I earn $600, where are we in 6 months?")
- Goal tracking against the $10–20k/yr side-income target
- Push notification when the review queue fills
- Bank sync (SimpleFIN Bridge, ~$15/yr — the schema already accommodates it)
