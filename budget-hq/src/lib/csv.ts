// CSV parsing, column guessing, and the dedupe fingerprint that makes
// re-importing an overlapping bank statement a no-op.

import { parseMoney } from "./money";

/**
 * RFC4180-ish CSV parser. Handles quoted fields, embedded commas, escaped
 * quotes (""), CRLF, and newlines inside quotes. Written by hand because the
 * whole point is predictable behavior on messy bank exports.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  // Strip a UTF-8 BOM — several banks emit one and it poisons the first header.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  while (i < text.length) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }

    if (c === '"') {
      inQuotes = true;
      i++;
      continue;
    }

    if (c === ",") {
      row.push(field);
      field = "";
      i++;
      continue;
    }

    if (c === "\r") {
      // Swallow CR; the LF that follows ends the row.
      i++;
      continue;
    }

    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }

    field += c;
    i++;
  }

  // Flush the trailing field/row if the file didn't end with a newline.
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop rows that are entirely empty (trailing blank lines).
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

export type ColumnMap = {
  date: number | null;
  payee: number | null;
  amount: number | null;
  debit: number | null;
  credit: number | null;
};

const DATE_HINTS = ["date", "posted", "posting", "transaction date", "trans date", "time"];
const PAYEE_HINTS = ["description", "payee", "name", "merchant", "memo", "details", "narrative"];
const AMOUNT_HINTS = ["amount", "value", "transaction amount"];
const DEBIT_HINTS = ["debit", "withdrawal", "money out", "paid out", "charge"];
const CREDIT_HINTS = ["credit", "deposit", "money in", "paid in"];

function scoreHeader(header: string, hints: string[]): number {
  const h = header.trim().toLowerCase();
  if (!h) return 0;
  for (const hint of hints) {
    if (h === hint) return 3;
    if (h.includes(hint)) return 2;
  }
  return 0;
}

/**
 * Guess which columns hold what. Banks are wildly inconsistent, so this is a
 * best effort — the import UI always shows the mapping for confirmation.
 *
 * Debit/credit columns are detected separately from a single signed `amount`
 * column, because plenty of exports use one pair or the other.
 */
export function guessColumns(headers: string[]): ColumnMap {
  const pick = (hints: string[], exclude: number[] = []): number | null => {
    let best: number | null = null;
    let bestScore = 0;
    headers.forEach((h, idx) => {
      if (exclude.includes(idx)) return;
      const s = scoreHeader(h, hints);
      if (s > bestScore) {
        bestScore = s;
        best = idx;
      }
    });
    return bestScore > 0 ? best : null;
  };

  const date = pick(DATE_HINTS);
  const payee = pick(PAYEE_HINTS, date === null ? [] : [date]);
  const debit = pick(DEBIT_HINTS);
  const credit = pick(CREDIT_HINTS);

  // Only look for a single signed amount column if we didn't find a debit/credit pair.
  const taken = [date, payee, debit, credit].filter((n): n is number => n !== null);
  const amount = debit !== null && credit !== null ? null : pick(AMOUNT_HINTS, taken);

  return { date, payee, amount, debit, credit };
}

/**
 * Parse a date cell into "YYYY-MM-DD".
 * Assumes US month-first ordering for slash dates, which is what this
 * household's bank emits. ISO dates pass through unchanged.
 */
export function parseDate(raw: string): string | null {
  const s = (raw || "").trim();
  if (!s) return null;

  // ISO: 2026-08-16 (optionally with a time component)
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const [, y, m, d] = iso;
    return toIso(Number(y), Number(m), Number(d));
  }

  // Slash or dash separated: 8/16/2026, 08-16-26
  const us = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (us) {
    const [, a, b, c] = us;
    let year = Number(c);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    return toIso(year, Number(a), Number(b));
  }

  // Fall back to Date parsing for things like "Aug 16, 2026".
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return toIso(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
  }

  return null;
}

function toIso(y: number, m: number, d: number): string | null {
  if (!y || !m || !d) return null;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * Collapse a payee to a stable comparison key: uppercase, punctuation stripped,
 * whitespace collapsed. Trailing reference numbers are common noise, but we
 * keep digits here because some real payees ("SHELL 1234") need them to differ.
 */
export function normalizePayee(raw: string): string {
  return (raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The key a rule matches on: the first 3 normalized words of a payee.
 * Specific enough that "AMZN MKTP US" and "AMZN PRIME MEMBERSHIP" don't collide,
 * loose enough that per-transaction reference numbers don't fragment it.
 */
export function ruleKey(payee: string): string {
  return normalizePayee(payee).split(" ").filter(Boolean).slice(0, 3).join(" ");
}

/**
 * The dedupe fingerprint: date|cents|normalized-payee|occurrence.
 *
 * `occurrence` distinguishes genuinely repeated identical transactions on the
 * same day (two $4.50 coffees) from the same transaction seen twice across
 * overlapping statement exports. Unique per household in the database.
 */
export function importKey(
  date: string,
  cents: number,
  payee: string,
  occurrence: number
): string {
  return `${date}|${cents}|${normalizePayee(payee)}|${occurrence}`;
}

export type ParsedRow = {
  occurred_on: string;
  amount_cents: number;
  payee: string;
  import_key: string;
};

export type BuildResult = {
  rows: ParsedRow[];
  skipped: number;
};

/**
 * Turn raw CSV rows into transaction rows, assigning occurrence indexes so that
 * repeated identical transactions within one file each get a distinct key.
 *
 * Rows missing a usable date or amount are skipped and counted.
 */
export function buildRows(dataRows: string[][], map: ColumnMap): BuildResult {
  const rows: ParsedRow[] = [];
  const seen = new Map<string, number>();
  let skipped = 0;

  for (const r of dataRows) {
    const dateRaw = map.date !== null ? r[map.date] : "";
    const date = parseDate(dateRaw || "");
    if (!date) {
      skipped++;
      continue;
    }

    const cents = amountFromRow(r, map);
    if (cents === null) {
      skipped++;
      continue;
    }

    const payee = (map.payee !== null ? r[map.payee] : "")?.trim() || "";

    // Count how many identical (date, cents, payee) triples we've already seen
    // in THIS file — that count is the occurrence index.
    const base = `${date}|${cents}|${normalizePayee(payee)}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);

    rows.push({
      occurred_on: date,
      amount_cents: cents,
      payee,
      import_key: importKey(date, cents, payee, occurrence),
    });
  }

  return { rows, skipped };
}

/**
 * Resolve the signed amount for a row.
 * A debit/credit pair collapses into one signed number: debits are negative
 * (money out), credits positive (money in).
 */
function amountFromRow(r: string[], map: ColumnMap): number | null {
  if (map.debit !== null || map.credit !== null) {
    const debit = map.debit !== null ? parseMoney(r[map.debit]) : null;
    const credit = map.credit !== null ? parseMoney(r[map.credit]) : null;

    if (debit !== null && debit !== 0) return -Math.abs(debit);
    if (credit !== null && credit !== 0) return Math.abs(credit);
    // Both blank or both zero — nothing usable.
    if (debit === null && credit === null) return null;
    return 0;
  }

  if (map.amount !== null) return parseMoney(r[map.amount]);
  return null;
}
