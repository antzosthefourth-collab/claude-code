// The math behind the home screen: the gap, month totals, subscription
// detection, and cut opportunities.
//
// Everything here is pure and takes plain arrays, so it is testable without a
// database or a browser.

import { monthKey, perMonth } from "./money";
import { ruleKey } from "./csv";
import type { Category, Commitment, Transaction } from "./types";

/**
 * Gig income is MEASURED, not declared. Only categories that are both
 * kind='income' and class='variable' count toward closing the gap — salary
 * lives in `commitments` instead.
 */
export function isGigCategory(c: Category): boolean {
  return c.kind === "income" && c.class === "variable";
}

export type Gap = {
  /** Recurring expenses normalized to monthly, plus the household buffer. */
  obligationsCents: number;
  /** Recurring income (salary) normalized to monthly. */
  fixedIncomeCents: number;
  /** What gig work must cover this month, before anything earned. */
  targetCents: number;
  /** Variable income actually earned this month, from transactions. */
  gigEarnedCents: number;
  /** What is still left to earn. Zero once the target is met. */
  remainingCents: number;
  /** True once gig earnings have covered the target. */
  covered: boolean;
};

/**
 * The one question the home screen answers:
 * how much does gig work have to cover this month?
 */
export function computeGap(args: {
  commitments: Commitment[];
  categories: Category[];
  transactions: Transaction[];
  bufferCents: number;
  month?: string;
}): Gap {
  const { commitments, categories, transactions, bufferCents } = args;
  const month = args.month ?? monthKey(new Date());

  const active = commitments.filter((c) => c.status === "active");

  const obligationsCents =
    active
      .filter((c) => c.kind === "expense")
      .reduce((sum, c) => sum + perMonth(Math.abs(c.amount_cents), c.cadence), 0) +
    Math.max(0, bufferCents);

  const fixedIncomeCents = active
    .filter((c) => c.kind === "income")
    .reduce((sum, c) => sum + perMonth(Math.abs(c.amount_cents), c.cadence), 0);

  const targetCents = Math.max(0, obligationsCents - fixedIncomeCents);

  const gigIds = new Set(categories.filter(isGigCategory).map((c) => c.id));
  const gigEarnedCents = transactions
    .filter((t) => monthKey(t.occurred_on) === month)
    .filter((t) => t.category_id !== null && gigIds.has(t.category_id))
    // Only money in counts; a refund against a gig category shouldn't inflate it.
    .reduce((sum, t) => sum + Math.max(0, t.amount_cents), 0);

  const remainingCents = Math.max(0, targetCents - gigEarnedCents);

  return {
    obligationsCents,
    fixedIncomeCents,
    targetCents,
    gigEarnedCents,
    remainingCents,
    covered: gigEarnedCents >= targetCents,
  };
}

export type MonthTotals = {
  month: string;
  inCents: number;
  outCents: number;
  netCents: number;
};

/** Income/expense totals for a single month, measured from transactions. */
export function monthTotals(transactions: Transaction[], month: string): MonthTotals {
  let inCents = 0;
  let outCents = 0;

  for (const t of transactions) {
    if (monthKey(t.occurred_on) !== month) continue;
    if (t.amount_cents >= 0) inCents += t.amount_cents;
    else outCents += Math.abs(t.amount_cents);
  }

  return { month, inCents, outCents, netCents: inCents - outCents };
}

/** Totals for a list of months, in the order given. */
export function historyTotals(transactions: Transaction[], months: string[]): MonthTotals[] {
  return months.map((m) => monthTotals(transactions, m));
}

export type Subscription = {
  key: string;
  payee: string;
  monthsSeen: number;
  averageCents: number;
  lastSeen: string;
  /** Widest observed spread as a fraction of the average. */
  variance: number;
};

const SUBSCRIPTION_MIN_MONTHS = 3;
const SUBSCRIPTION_MAX_VARIANCE = 0.15;

/**
 * Find recurring charges that look like subscriptions.
 *
 * Requires 3+ DISTINCT months and amount stability within 15%. The stability
 * test is what deliberately excludes frequent-but-variable spend like groceries
 * or gas — those recur monthly but never for the same amount.
 */
export function detectSubscriptions(transactions: Transaction[]): Subscription[] {
  const groups = new Map<
    string,
    { payee: string; months: Set<string>; amounts: number[]; lastSeen: string }
  >();

  for (const t of transactions) {
    // Only outgoing money can be a subscription.
    if (t.amount_cents >= 0) continue;
    const key = ruleKey(t.payee);
    if (!key) continue;

    const g = groups.get(key) ?? {
      payee: t.payee,
      months: new Set<string>(),
      amounts: [],
      lastSeen: t.occurred_on,
    };
    g.months.add(monthKey(t.occurred_on));
    g.amounts.push(Math.abs(t.amount_cents));
    if (t.occurred_on > g.lastSeen) g.lastSeen = t.occurred_on;
    groups.set(key, g);
  }

  const out: Subscription[] = [];

  for (const [key, g] of groups) {
    if (g.months.size < SUBSCRIPTION_MIN_MONTHS) continue;

    const avg = g.amounts.reduce((a, b) => a + b, 0) / g.amounts.length;
    if (avg <= 0) continue;

    const min = Math.min(...g.amounts);
    const max = Math.max(...g.amounts);
    const variance = (max - min) / avg;
    if (variance > SUBSCRIPTION_MAX_VARIANCE) continue;

    out.push({
      key,
      payee: g.payee,
      monthsSeen: g.months.size,
      averageCents: Math.round(avg),
      lastSeen: g.lastSeen,
      variance,
    });
  }

  // Biggest recurring drain first — that's the one worth cancelling.
  return out.sort((a, b) => b.averageCents - a.averageCents);
}

export type CutOpportunity = {
  categoryId: string;
  name: string;
  monthlyAverageCents: number;
  totalCents: number;
  monthsCounted: number;
};

/**
 * Discretionary spend ranked by monthly average — the "what could we actually
 * cut" list. Only discretionary categories qualify; must-pays aren't choices.
 */
export function cutOpportunities(args: {
  transactions: Transaction[];
  categories: Category[];
  months: string[];
}): CutOpportunity[] {
  const { transactions, categories, months } = args;
  const monthSet = new Set(months);

  const discretionary = new Map(
    categories.filter((c) => c.kind === "expense" && c.class === "discretionary").map((c) => [c.id, c])
  );

  const totals = new Map<string, { total: number; months: Set<string> }>();

  for (const t of transactions) {
    if (t.amount_cents >= 0) continue;
    if (!t.category_id || !discretionary.has(t.category_id)) continue;
    const m = monthKey(t.occurred_on);
    if (!monthSet.has(m)) continue;

    const entry = totals.get(t.category_id) ?? { total: 0, months: new Set<string>() };
    entry.total += Math.abs(t.amount_cents);
    entry.months.add(m);
    totals.set(t.category_id, entry);
  }

  const out: CutOpportunity[] = [];
  for (const [categoryId, entry] of totals) {
    const cat = discretionary.get(categoryId);
    if (!cat) continue;
    const monthsCounted = Math.max(1, entry.months.size);
    out.push({
      categoryId,
      name: cat.name,
      totalCents: entry.total,
      monthsCounted,
      monthlyAverageCents: Math.round(entry.total / monthsCounted),
    });
  }

  return out.sort((a, b) => b.monthlyAverageCents - a.monthlyAverageCents);
}

/** Spend by category for one month, biggest first. Powers the home spend list. */
export function spendByCategory(args: {
  transactions: Transaction[];
  categories: Category[];
  month: string;
}): { categoryId: string | null; name: string; cents: number }[] {
  const { transactions, categories, month } = args;
  const byId = new Map(categories.map((c) => [c.id, c]));
  const totals = new Map<string | null, number>();

  for (const t of transactions) {
    if (t.amount_cents >= 0) continue;
    if (monthKey(t.occurred_on) !== month) continue;
    const key = t.category_id;
    totals.set(key, (totals.get(key) ?? 0) + Math.abs(t.amount_cents));
  }

  return Array.from(totals.entries())
    .map(([categoryId, cents]) => ({
      categoryId,
      name: categoryId ? byId.get(categoryId)?.name ?? "Uncategorized" : "Uncategorized",
      cents,
    }))
    .sort((a, b) => b.cents - a.cents);
}

/** Transactions still needing a category — the Review queue. */
export function reviewQueue(transactions: Transaction[]): Transaction[] {
  return transactions
    .filter((t) => t.category_id === null)
    .sort((a, b) => (a.occurred_on < b.occurred_on ? 1 : -1));
}
