// Money is integer cents everywhere in this app. No floats, ever.
// Sign convention: negative = money out, positive = money in.

export type Cadence =
  | "weekly"
  | "biweekly"
  | "semimonthly"
  | "monthly"
  | "quarterly"
  | "semiannual"
  | "yearly";

export const CADENCES: { value: Cadence; label: string }[] = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "semimonthly", label: "Twice a month" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Every 3 months" },
  { value: "semiannual", label: "Every 6 months" },
  { value: "yearly", label: "Yearly" },
];

// How many times a cadence occurs per year. Monthly math derives from this so
// that weekly (52/yr, not 4/mo) and yearly both normalize honestly.
const PER_YEAR: Record<Cadence, number> = {
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
  quarterly: 4,
  semiannual: 2,
  yearly: 1,
};

/**
 * Normalize any cadence to a monthly amount in cents.
 * Rounds to the nearest cent — callers get an integer back.
 */
export function perMonth(amountCents: number, cadence: Cadence): number {
  const perYear = PER_YEAR[cadence] ?? 12;
  return Math.round((amountCents * perYear) / 12);
}

/** Normalize any cadence to a yearly amount in cents. */
export function perYear(amountCents: number, cadence: Cadence): number {
  return Math.round(amountCents * (PER_YEAR[cadence] ?? 12));
}

/**
 * Parse a human/bank-written money string into integer cents.
 *
 * Handles: "$1,234.56", "1234.56", "(45.00)" -> negative, "45.00-" -> negative,
 * "-45", "1.5" -> 150, "" -> null, "abc" -> null.
 * Returns null when there is no parseable number, so callers can tell
 * "absent" from "zero".
 */
export function parseMoney(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return Math.round(raw * 100);
  }

  let s = raw.trim();
  if (!s) return null;

  let negative = false;

  // Accounting style: (1,234.56) means negative.
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }

  // Trailing minus, as some exports emit.
  if (/-\s*$/.test(s)) {
    negative = true;
    s = s.replace(/-\s*$/, "");
  }

  if (/^\s*-/.test(s)) {
    negative = true;
    s = s.replace(/^\s*-/, "");
  }

  // Drop currency symbols, thousands separators, spaces.
  s = s.replace(/[^0-9.]/g, "");
  if (!s || s === ".") return null;

  const parts = s.split(".");
  const intPart = parts[0] || "0";
  // Anything past the first dot is the fraction; ignore stray extra dots.
  const fracRaw = parts.length > 1 ? parts.slice(1).join("") : "";

  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracRaw)) return null;
  if (intPart === "" && fracRaw === "") return null;

  // Pad/truncate the fraction to exactly 2 digits, rounding on the 3rd.
  let cents: number;
  if (fracRaw.length === 0) {
    cents = Number(intPart) * 100;
  } else {
    const twoDigits = fracRaw.slice(0, 2).padEnd(2, "0");
    let sub = Number(twoDigits);
    if (fracRaw.length > 2 && Number(fracRaw[2]) >= 5) sub += 1;
    cents = Number(intPart) * 100 + sub;
  }

  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

/** "$1,234.56" — always signed the way the caller stored it. */
export function formatCents(cents: number, opts: { sign?: boolean } = {}): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const body = `$${dollars.toLocaleString("en-US")}.${String(rem).padStart(2, "0")}`;
  if (negative) return `-${body}`;
  if (opts.sign) return `+${body}`;
  return body;
}

/** "$1,235" — for dashboard tiles where cents are noise. */
export function formatWhole(cents: number): string {
  const negative = cents < 0;
  const abs = Math.round(Math.abs(cents) / 100);
  const body = `$${abs.toLocaleString("en-US")}`;
  return negative ? `-${body}` : body;
}

/** Month key helpers. Months are "YYYY-MM" strings throughout the app. */
export function monthKey(d: Date | string): string {
  if (typeof d === "string") return d.slice(0, 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, 1));
  return date.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** Walk back `count` months from `from`, newest last. */
export function recentMonths(count: number, from: Date = new Date()): string[] {
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(from.getFullYear(), from.getMonth() - i, 1));
    out.push(monthKey(d));
  }
  return out;
}
