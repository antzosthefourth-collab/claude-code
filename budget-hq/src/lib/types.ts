import type { Cadence } from "./money";

export type CategoryKind = "income" | "expense";
export type CategoryClass = "fixed" | "variable" | "flexible" | "discretionary";

export type Household = {
  id: string;
  name: string;
  join_code: string;
  buffer_cents: number;
  created_at?: string;
};

export type Member = {
  household_id: string;
  user_id: string;
  display_name: string;
  joined_at?: string;
};

export type Category = {
  id: string;
  household_id: string;
  name: string;
  kind: CategoryKind;
  class: CategoryClass;
  grp: string;
  archived: boolean;
  sort: number;
};

/** Holds recurring bills AND fixed income streams, distinguished by `kind`. */
export type Commitment = {
  id: string;
  household_id: string;
  category_id: string | null;
  label: string;
  kind: CategoryKind;
  amount_cents: number;
  cadence: Cadence;
  due_day: number | null;
  status: "active" | "paused";
  source: string;
  note: string;
  sort: number;
};

export type Transaction = {
  id: string;
  household_id: string;
  category_id: string | null;
  occurred_on: string;
  amount_cents: number;
  payee: string;
  note: string;
  import_key: string | null;
  batch_id: string | null;
  created_by?: string | null;
  created_at?: string;
};

export type Rule = {
  id: string;
  household_id: string;
  match: string;
  category_id: string;
  hits: number;
};

export type ImportBatch = {
  id: string;
  household_id: string;
  filename: string;
  row_count: number;
  inserted_count: number;
  skipped_count: number;
  created_at?: string;
};
