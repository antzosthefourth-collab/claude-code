"use client";

import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { cutOpportunities, detectSubscriptions, historyTotals } from "@/lib/analysis";
import { formatCents, formatWhole, monthLabel, recentMonths } from "@/lib/money";

type Tab = "cuts" | "subs" | "history";

export default function TrendsPage() {
  const { transactions, categories, saveCommitment } = useStore();
  const [tab, setTab] = useState<Tab>("cuts");
  const [promoted, setPromoted] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);

  const months = useMemo(() => recentMonths(6), []);
  const history = useMemo(() => historyTotals(transactions, months), [transactions, months]);
  const subs = useMemo(() => detectSubscriptions(transactions), [transactions]);
  const cuts = useMemo(
    () => cutOpportunities({ transactions, categories, months }),
    [transactions, categories, months]
  );

  /** Turn a detected subscription into a real monthly must-pay. */
  async function promote(key: string, label: string, cents: number) {
    setErr(null);
    try {
      await saveCommitment({
        label,
        kind: "expense",
        amount_cents: cents,
        cadence: "monthly",
        status: "active",
        source: "detected",
      });
      setPromoted((prev) => new Set(prev).add(key));
    } catch (e: any) {
      setErr(e?.message ?? "Could not add that.");
    }
  }

  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-xl font-semibold">Trends</h1>

      <div className="flex gap-2">
        <Tab id="cuts" tab={tab} setTab={setTab}>
          Cuts
        </Tab>
        <Tab id="subs" tab={tab} setTab={setTab}>
          Subscriptions
        </Tab>
        <Tab id="history" tab={tab} setTab={setTab}>
          History
        </Tab>
      </div>

      {tab === "cuts" && (
        <section className="card">
          <h2 className="mb-1 text-sm font-semibold text-muted">Discretionary, per month</h2>
          <p className="mb-3 text-xs text-muted">
            Averaged over the months you actually spent in each category. Must-pays aren&apos;t
            listed — they aren&apos;t choices.
          </p>
          {cuts.length === 0 ? (
            <p className="text-sm text-muted">
              Nothing categorized as discretionary yet. Work the review queue and this fills in.
            </p>
          ) : (
            <ul className="space-y-3">
              {cuts.map((c) => {
                const peak = cuts[0].monthlyAverageCents || 1;
                return (
                  <li key={c.categoryId}>
                    <div className="flex justify-between text-sm">
                      <span>{c.name}</span>
                      <span className="font-medium">{formatCents(c.monthlyAverageCents)}/mo</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-edge">
                      <div
                        className="h-full rounded-full bg-warn"
                        style={{ width: `${Math.round((c.monthlyAverageCents / peak) * 100)}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {tab === "subs" && (
        <section className="card">
          <h2 className="mb-1 text-sm font-semibold text-muted">What are these even?</h2>
          <p className="mb-3 text-xs text-muted">
            Charges seen in 3+ different months at a stable amount. Groceries and gas don&apos;t
            qualify — they recur, but never for the same amount.
          </p>
          {subs.length === 0 ? (
            <p className="text-sm text-muted">
              Nothing detected yet. Detection needs at least 3 months of statements.
            </p>
          ) : (
            <ul className="space-y-3">
              {subs.map((s) => (
                <li key={s.key} className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{s.payee}</p>
                    <p className="text-xs text-muted">
                      {s.monthsSeen} months · last {s.lastSeen}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-medium">{formatCents(s.averageCents)}</p>
                    {promoted.has(s.key) ? (
                      <span className="text-xs text-good">added ✓</span>
                    ) : (
                      <button
                        className="text-xs text-accent"
                        onClick={() => promote(s.key, s.payee, s.averageCents)}
                      >
                        make a must-pay
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-muted">
            Yearly total if nothing changes:{" "}
            <span className="font-medium text-white">
              {formatWhole(subs.reduce((sum, s) => sum + s.averageCents, 0) * 12)}
            </span>
          </p>
        </section>
      )}

      {tab === "history" && (
        <section className="card">
          <h2 className="mb-3 text-sm font-semibold text-muted">Last 6 months</h2>
          <ul className="space-y-3">
            {[...history].reverse().map((h) => (
              <li key={h.month} className="flex items-center justify-between text-sm">
                <span className="text-muted">{monthLabel(h.month)}</span>
                <span className="flex gap-3">
                  <span className="text-good">+{formatWhole(h.inCents)}</span>
                  <span className="text-bad">-{formatWhole(h.outCents)}</span>
                  <span
                    className={`w-20 text-right font-semibold ${
                      h.netCents >= 0 ? "text-good" : "text-bad"
                    }`}
                  >
                    {h.netCents >= 0 ? "+" : ""}
                    {formatWhole(h.netCents)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {err && <p className="text-sm text-bad">{err}</p>}
    </div>
  );
}

function Tab({
  id,
  tab,
  setTab,
  children,
}: {
  id: Tab;
  tab: Tab;
  setTab: (t: Tab) => void;
  children: React.ReactNode;
}) {
  const active = tab === id;
  return (
    <button
      onClick={() => setTab(id)}
      className={`flex-1 rounded-xl px-3 py-2 text-sm ${
        active ? "bg-accent font-semibold text-ink" : "border border-edge bg-panel text-muted"
      }`}
    >
      {children}
    </button>
  );
}
