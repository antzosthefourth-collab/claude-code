import { describe, it, expect } from "vitest";
import { parseMoney, perMonth, formatCents, recentMonths } from "../src/lib/money";
import {
  parseCsv,
  guessColumns,
  parseDate,
  normalizePayee,
  ruleKey,
  importKey,
  buildRows,
} from "../src/lib/csv";
import { computeGap, detectSubscriptions, monthTotals, cutOpportunities } from "../src/lib/analysis";
import type { Category, Commitment, Transaction } from "../src/lib/types";

// ---------------------------------------------------------------- helpers

const cat = (over: Partial<Category> & { id: string; name: string }): Category => ({
  household_id: "h1",
  kind: "expense",
  class: "flexible",
  grp: "Everyday",
  archived: false,
  sort: 0,
  ...over,
});

const txn = (over: Partial<Transaction> & { id: string; occurred_on: string; amount_cents: number }): Transaction => ({
  household_id: "h1",
  category_id: null,
  payee: "",
  note: "",
  import_key: null,
  batch_id: null,
  ...over,
});

const commit = (
  over: Partial<Commitment> & { id: string; label: string; amount_cents: number }
): Commitment => ({
  household_id: "h1",
  category_id: null,
  kind: "expense",
  cadence: "monthly",
  due_day: null,
  status: "active",
  source: "manual",
  note: "",
  sort: 0,
  ...over,
});

// ------------------------------------------------------------------ money

describe("money", () => {
  it("parses plain decimals into integer cents", () => {
    expect(parseMoney("12.34")).toBe(1234);
    expect(parseMoney("0.99")).toBe(99);
    expect(parseMoney("1.5")).toBe(150);
    expect(parseMoney("7")).toBe(700);
  });

  it("parses currency symbols and thousands separators", () => {
    expect(parseMoney("$1,234.56")).toBe(123456);
    expect(parseMoney(" $ 2,000 ")).toBe(200000);
  });

  it("treats parenthesized amounts as negative", () => {
    expect(parseMoney("(45.00)")).toBe(-4500);
    expect(parseMoney("($1,200.00)")).toBe(-120000);
  });

  it("handles leading and trailing minus signs", () => {
    expect(parseMoney("-45.00")).toBe(-4500);
    expect(parseMoney("45.00-")).toBe(-4500);
  });

  it("returns null for unparseable input, distinguishing absent from zero", () => {
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("   ")).toBeNull();
    expect(parseMoney("pending")).toBeNull();
    expect(parseMoney("0.00")).toBe(0);
  });

  it("normalizes cadences to monthly without drifting", () => {
    expect(perMonth(120000, "yearly")).toBe(10000);
    expect(perMonth(200000, "monthly")).toBe(200000);
    expect(perMonth(10000, "weekly")).toBe(43333); // 52 weeks / 12 months
    expect(perMonth(10000, "biweekly")).toBe(21667); // 26 / 12
    expect(perMonth(30000, "quarterly")).toBe(10000);
  });

  it("formats cents back to display strings", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(-4500)).toBe("-$45.00");
    expect(formatCents(5)).toBe("$0.05");
  });

  it("walks back N months ending with the current one", () => {
    const months = recentMonths(3, new Date(Date.UTC(2026, 7, 16)));
    expect(months).toEqual(["2026-06", "2026-07", "2026-08"]);
  });
});

// -------------------------------------------------------------------- csv

describe("csv parsing", () => {
  it("parses a simple file", () => {
    const rows = parseCsv("Date,Description,Amount\n2026-08-01,Coffee,-4.50");
    expect(rows).toEqual([
      ["Date", "Description", "Amount"],
      ["2026-08-01", "Coffee", "-4.50"],
    ]);
  });

  it("respects commas inside quoted fields", () => {
    const rows = parseCsv('Date,Description,Amount\n2026-08-01,"SAFEWAY #1234, SEATTLE",-52.10');
    expect(rows[1][1]).toBe("SAFEWAY #1234, SEATTLE");
    expect(rows[1]).toHaveLength(3);
  });

  it("unescapes doubled quotes", () => {
    const rows = parseCsv('A\n"He said ""hi"""');
    expect(rows[1][0]).toBe('He said "hi"');
  });

  it("handles CRLF line endings and a UTF-8 BOM", () => {
    const rows = parseCsv("﻿Date,Amount\r\n2026-08-01,-4.50\r\n");
    expect(rows[0][0]).toBe("Date");
    expect(rows[1]).toEqual(["2026-08-01", "-4.50"]);
  });

  it("drops entirely blank rows", () => {
    const rows = parseCsv("Date,Amount\n\n2026-08-01,-4.50\n\n");
    expect(rows).toHaveLength(2);
  });

  it("guesses a signed-amount column layout", () => {
    const map = guessColumns(["Posted Date", "Description", "Amount"]);
    expect(map.date).toBe(0);
    expect(map.payee).toBe(1);
    expect(map.amount).toBe(2);
  });

  it("guesses a debit/credit pair instead of a single amount", () => {
    const map = guessColumns(["Transaction Date", "Payee", "Debit", "Credit"]);
    expect(map.date).toBe(0);
    expect(map.payee).toBe(1);
    expect(map.debit).toBe(2);
    expect(map.credit).toBe(3);
    expect(map.amount).toBeNull();
  });

  it("parses the date formats banks actually emit", () => {
    expect(parseDate("2026-08-16")).toBe("2026-08-16");
    expect(parseDate("8/16/2026")).toBe("2026-08-16");
    expect(parseDate("08-16-26")).toBe("2026-08-16");
    expect(parseDate("")).toBeNull();
    expect(parseDate("not a date")).toBeNull();
  });

  it("normalizes payees for comparison", () => {
    expect(normalizePayee("  AMZN Mktp US*2X4B1  ")).toBe("AMZN MKTP US 2X4B1");
    expect(normalizePayee("netflix.com")).toBe("NETFLIX COM");
  });

  it("keys rules on the first three normalized words", () => {
    expect(ruleKey("AMZN Mktp US*2X4B1")).toBe("AMZN MKTP US");
    expect(ruleKey("AMZN Prime Membership Fee")).toBe("AMZN PRIME MEMBERSHIP");
    // The point of 3 words: these two must not collide.
    expect(ruleKey("AMZN Mktp US*2X4B1")).not.toBe(ruleKey("AMZN Prime Membership Fee"));
  });
});

// ----------------------------------------------------------------- dedupe

describe("import dedupe", () => {
  it("builds the documented fingerprint shape", () => {
    expect(importKey("2026-08-01", -450, "Coffee Shop", 0)).toBe("2026-08-01|-450|COFFEE SHOP|0");
  });

  it("gives repeated identical transactions distinct occurrence indexes", () => {
    const rows = [
      ["2026-08-01", "COFFEE", "-4.50"],
      ["2026-08-01", "COFFEE", "-4.50"],
    ];
    const { rows: built } = buildRows(rows, { date: 0, payee: 1, amount: 2, debit: null, credit: null });
    expect(built).toHaveLength(2);
    expect(built[0].import_key).toBe("2026-08-01|-450|COFFEE|0");
    expect(built[1].import_key).toBe("2026-08-01|-450|COFFEE|1");
  });

  it("produces identical keys when the same statement is imported twice", () => {
    const rows = [
      ["2026-08-01", "COFFEE", "-4.50"],
      ["2026-08-02", "SAFEWAY", "-52.10"],
      ["2026-08-01", "COFFEE", "-4.50"],
    ];
    const map = { date: 0, payee: 1, amount: 2, debit: null, credit: null };
    const first = buildRows(rows, map).rows.map((r) => r.import_key);
    const second = buildRows(rows, map).rows.map((r) => r.import_key);
    // Same input, same keys — so the unique index makes the re-import a no-op.
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(3);
  });

  it("collapses a debit/credit pair into one signed amount", () => {
    const rows = [
      ["2026-08-01", "PAYCHECK", "", "1500.00"],
      ["2026-08-02", "MORTGAGE", "2000.00", ""],
    ];
    const { rows: built } = buildRows(rows, { date: 0, payee: 1, amount: null, debit: 2, credit: 3 });
    expect(built[0].amount_cents).toBe(150000); // credit -> money in
    expect(built[1].amount_cents).toBe(-200000); // debit -> money out
  });

  it("skips rows with no usable date or amount, and counts them", () => {
    const rows = [
      ["2026-08-01", "COFFEE", "-4.50"],
      ["", "ORPHAN", "-1.00"],
      ["2026-08-03", "PENDING", "pending"],
    ];
    const result = buildRows(rows, { date: 0, payee: 1, amount: 2, debit: null, credit: null });
    expect(result.rows).toHaveLength(1);
    expect(result.skipped).toBe(2);
  });
});

// -------------------------------------------------------------- gap math

describe("the gap", () => {
  const categories = [
    cat({ id: "gig", name: "Gig income", kind: "income", class: "variable" }),
    cat({ id: "salary", name: "Paycheck", kind: "income", class: "fixed" }),
  ];

  const commitments = [
    commit({ id: "m", label: "Mortgage", amount_cents: 200000 }),
    commit({ id: "c", label: "Car", amount_cents: 40000 }),
    commit({ id: "i", label: "Insurance", amount_cents: 120000, cadence: "yearly" }),
    commit({ id: "s", label: "Salary", amount_cents: 150000, kind: "income" }),
  ];

  it("computes obligations minus fixed income, including the buffer", () => {
    const gap = computeGap({
      commitments,
      categories,
      transactions: [],
      bufferCents: 25000,
      month: "2026-08",
    });
    // 200000 + 40000 + (120000/12 = 10000) + 25000 buffer = 275000
    expect(gap.obligationsCents).toBe(275000);
    expect(gap.fixedIncomeCents).toBe(150000);
    expect(gap.targetCents).toBe(125000);
  });

  it("measures gig income from transactions, not from declarations", () => {
    const transactions = [
      txn({ id: "t1", occurred_on: "2026-08-05", amount_cents: 50000, category_id: "gig" }),
      // A salary deposit categorized as fixed income must NOT close the gap —
      // it is already counted in commitments.
      txn({ id: "t2", occurred_on: "2026-08-01", amount_cents: 150000, category_id: "salary" }),
    ];
    const gap = computeGap({ commitments, categories, transactions, bufferCents: 25000, month: "2026-08" });
    expect(gap.gigEarnedCents).toBe(50000);
    expect(gap.remainingCents).toBe(75000);
    expect(gap.covered).toBe(false);
  });

  it("ignores gig income from other months", () => {
    const transactions = [
      txn({ id: "t1", occurred_on: "2026-07-30", amount_cents: 90000, category_id: "gig" }),
    ];
    const gap = computeGap({ commitments, categories, transactions, bufferCents: 25000, month: "2026-08" });
    expect(gap.gigEarnedCents).toBe(0);
  });

  it("clamps remaining at zero once the target is covered", () => {
    const transactions = [
      txn({ id: "t1", occurred_on: "2026-08-05", amount_cents: 200000, category_id: "gig" }),
    ];
    const gap = computeGap({ commitments, categories, transactions, bufferCents: 25000, month: "2026-08" });
    expect(gap.remainingCents).toBe(0);
    expect(gap.covered).toBe(true);
  });

  it("totals a month's money in and out", () => {
    const transactions = [
      txn({ id: "t1", occurred_on: "2026-08-01", amount_cents: 150000 }),
      txn({ id: "t2", occurred_on: "2026-08-02", amount_cents: -52100 }),
      txn({ id: "t3", occurred_on: "2026-07-31", amount_cents: -99900 }),
    ];
    const totals = monthTotals(transactions, "2026-08");
    expect(totals.inCents).toBe(150000);
    expect(totals.outCents).toBe(52100);
    expect(totals.netCents).toBe(97900);
  });
});

// ---------------------------------------------------- subscription detection

describe("subscription detection", () => {
  const stable = (id: string, month: string, payee: string, cents: number) =>
    txn({ id, occurred_on: `${month}-15`, amount_cents: cents, payee });

  it("detects a stable charge seen in three distinct months", () => {
    const subs = detectSubscriptions([
      stable("1", "2026-01", "NETFLIX.COM", -1599),
      stable("2", "2026-02", "NETFLIX.COM", -1599),
      stable("3", "2026-03", "NETFLIX.COM", -1599),
    ]);
    expect(subs).toHaveLength(1);
    expect(subs[0].payee).toBe("NETFLIX.COM");
    expect(subs[0].monthsSeen).toBe(3);
    expect(subs[0].averageCents).toBe(1599);
  });

  it("requires three months, not three charges", () => {
    const subs = detectSubscriptions([
      stable("1", "2026-01", "HULU", -1299),
      txn({ id: "2", occurred_on: "2026-01-20", amount_cents: -1299, payee: "HULU" }),
      stable("3", "2026-02", "HULU", -1299),
    ]);
    expect(subs).toHaveLength(0);
  });

  it("excludes frequent-but-variable spend like groceries", () => {
    const subs = detectSubscriptions([
      stable("1", "2026-01", "SAFEWAY", -8000),
      stable("2", "2026-02", "SAFEWAY", -12000),
      stable("3", "2026-03", "SAFEWAY", -15000),
    ]);
    expect(subs).toHaveLength(0);
  });

  it("tolerates small price drift inside the 15% band", () => {
    const subs = detectSubscriptions([
      stable("1", "2026-01", "SPOTIFY", -1000),
      stable("2", "2026-02", "SPOTIFY", -1050),
      stable("3", "2026-03", "SPOTIFY", -1100),
    ]);
    expect(subs).toHaveLength(1);
    expect(subs[0].variance).toBeLessThanOrEqual(0.15);
  });

  it("ignores incoming money entirely", () => {
    const subs = detectSubscriptions([
      stable("1", "2026-01", "PAYCHECK", 150000),
      stable("2", "2026-02", "PAYCHECK", 150000),
      stable("3", "2026-03", "PAYCHECK", 150000),
    ]);
    expect(subs).toHaveLength(0);
  });

  it("ranks the biggest recurring drain first", () => {
    const subs = detectSubscriptions([
      stable("1", "2026-01", "NETFLIX", -1599),
      stable("2", "2026-02", "NETFLIX", -1599),
      stable("3", "2026-03", "NETFLIX", -1599),
      stable("4", "2026-01", "STORAGE UNIT", -9500),
      stable("5", "2026-02", "STORAGE UNIT", -9500),
      stable("6", "2026-03", "STORAGE UNIT", -9500),
    ]);
    expect(subs.map((s) => s.payee)).toEqual(["STORAGE UNIT", "NETFLIX"]);
  });

  it("ranks discretionary cut opportunities by monthly average", () => {
    const categories = [
      cat({ id: "eat", name: "Eating out", class: "discretionary" }),
      cat({ id: "fun", name: "Fun", class: "discretionary" }),
      cat({ id: "mort", name: "Mortgage", class: "fixed" }),
    ];
    const transactions = [
      txn({ id: "1", occurred_on: "2026-07-04", amount_cents: -20000, category_id: "eat" }),
      txn({ id: "2", occurred_on: "2026-08-04", amount_cents: -30000, category_id: "eat" }),
      txn({ id: "3", occurred_on: "2026-08-06", amount_cents: -15000, category_id: "fun" }),
      // Must-pays are not opportunities — you can't cut the mortgage.
      txn({ id: "4", occurred_on: "2026-08-01", amount_cents: -200000, category_id: "mort" }),
    ];
    const cuts = cutOpportunities({ transactions, categories, months: ["2026-07", "2026-08"] });
    expect(cuts.map((c) => c.name)).toEqual(["Eating out", "Fun"]);
    expect(cuts[0].monthlyAverageCents).toBe(25000); // 50000 over 2 months
    expect(cuts[1].monthlyAverageCents).toBe(15000);
  });
});
