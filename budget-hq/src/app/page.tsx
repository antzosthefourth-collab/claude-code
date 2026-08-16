"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useStore } from "@/lib/store";
import { computeGap, historyTotals, spendByCategory, reviewQueue } from "@/lib/analysis";
import { formatWhole, formatCents, monthKey, monthLabel, perMonth, recentMonths } from "@/lib/money";

export default function HomePage() {
  const { household, categories, commitments, transactions } = useStore();
  const month = monthKey(new Date());

  const gap = useMemo(
    () =>
      computeGap({
        commitments,
        categories,
        transactions,
        bufferCents: household?.buffer_cents ?? 0,
        month,
      }),
    [commitments, categories, transactions, household, month]
  );

  const months = useMemo(() => recentMonths(6), []);
  const history = useMemo(() => historyTotals(transactions, months), [transactions, months]);
  const spend = useMemo(
    () => spendByCategory({ transactions, categories, month }).slice(0, 6),
    [transactions, categories, month]
  );
  const queue = useMemo(() => reviewQueue(transactions), [transactions]);

  const mustPays = useMemo(
    () =>
      commitments
        .filter((c) => c.kind === "expense" && c.status === "active")
        .map((c) => ({ ...c, monthly: perMonth(Math.abs(c.amount_cents), c.cadence) }))
        .sort((a, b) => b.monthly - a.monthly),
    [commitments]
  );

  const progress =
    gap.targetCents > 0 ? Math.min(1, gap.gigEarnedCents / gap.targetCents) : 1;

  const nothingSetUp = commitments.length === 0;

  return (
    <div className="space-y-4 pb-6">
      <header>
        <p className="text-sm text-muted">{monthLabel(month)}</p>
        <h1 className="text-xl font-semibold">{household?.name ?? "Budget HQ"}</h1>
      </header>

      {/* The one question this app exists to answer. */}
      <section className="card">
        <p className="text-sm text-muted">Gig work still has to cover</p>
        <p
          className={`mt-1 text-5xl font-bold tracking-tight ${
            gap.covered ? "text-good" : "text-white"
          }`}
        >
          {formatWhole(gap.remainingCents)}
        </p>

        {gap.covered ? (
          <p className="mt-2 text-sm text-good">
            Covered — {formatWhole(gap.gigEarnedCents)} earned against a{" "}
            {formatWhole(gap.targetCents)} target.
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted">
            {formatWhole(gap.gigEarnedCents)} earned of {formatWhole(gap.targetCents)} needed
          </p>
        )}

        <div className="mt-3 h-2 overflow-hidden rounded-full bg-edge">
          <div
            className={`h-full rounded-full ${gap.covered ? "bg-good" : "bg-accent"}`}
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted">Monthly obligations</dt>
            <dd className="font-semibold">{formatWhole(gap.obligationsCents)}</dd>
          </div>
          <div>
            <dt className="text-muted">Fixed income</dt>
            <dd className="font-semibold">{formatWhole(gap.fixedIncomeCents)}</dd>
          </div>
        </dl>

        {nothingSetUp && (
          <Link
            href="/setup"
            className="mt-4 block rounded-xl border border-accent px-4 py-3 text-center text-sm text-accent"
          >
            Add your bills and income to make this real →
          </Link>
        )}
      </section>

      {queue.length > 0 && (
        <Link href="/review" className="card flex items-center justify-between">
          <span className="text-sm">
            <span className="font-semibold text-warn">{queue.length}</span> transaction
            {queue.length === 1 ? "" : "s"} need a category
          </span>
          <span className="text-muted">→</span>
        </Link>
      )}

      {/* Runway strip: money in vs out for the last 6 months, newest right. */}
      <section className="card">
        <h2 className="mb-3 text-sm font-semibold text-muted">Last 6 months</h2>
        <div className="flex items-end justify-between gap-1.5">
          {history.map((h) => {
            const peak = Math.max(...history.map((x) => Math.max(x.inCents, x.outCents)), 1);
            const inH = Math.round((h.inCents / peak) * 44);
            const outH = Math.round((h.outCents / peak) * 44);
            return (
              <div key={h.month} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-12 items-end gap-0.5">
                  <div className="w-2 rounded-t bg-good" style={{ height: `${inH}px` }} />
                  <div className="w-2 rounded-t bg-bad" style={{ height: `${outH}px` }} />
                </div>
                <span
                  className={`text-[10px] ${h.netCents >= 0 ? "text-good" : "text-bad"}`}
                >
                  {h.netCents >= 0 ? "+" : ""}
                  {Math.round(h.netCents / 100)}
                </span>
                <span className="text-[10px] text-muted">{h.month.slice(5)}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-muted">Must pay, monthly</h2>
          <Link href="/setup" className="text-sm text-accent">
            Edit
          </Link>
        </div>
        {mustPays.length === 0 ? (
          <p className="text-sm text-muted">No bills added yet.</p>
        ) : (
          <ul className="space-y-2">
            {mustPays.slice(0, 8).map((c) => (
              <li key={c.id} className="flex justify-between text-sm">
                <span className="truncate pr-3">
                  {c.label}
                  {c.cadence !== "monthly" && (
                    <span className="ml-1 text-xs text-muted">({c.cadence})</span>
                  )}
                </span>
                <span className="shrink-0 font-medium">{formatCents(c.monthly)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2 className="mb-3 text-sm font-semibold text-muted">Spent this month</h2>
        {spend.length === 0 ? (
          <p className="text-sm text-muted">
            Nothing imported yet.{" "}
            <Link href="/import" className="text-accent">
              Import a statement
            </Link>
            .
          </p>
        ) : (
          <ul className="space-y-2">
            {spend.map((s) => (
              <li key={s.categoryId ?? "none"} className="flex justify-between text-sm">
                <span className="truncate pr-3">{s.name}</span>
                <span className="shrink-0 font-medium">{formatCents(s.cents)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
