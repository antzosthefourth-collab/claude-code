"use client";

import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { reviewQueue } from "@/lib/analysis";
import { ruleKey } from "@/lib/csv";
import { formatCents } from "@/lib/money";

/**
 * One transaction at a time. Every tap writes a rule keyed on the first 3
 * normalized words of the payee, so the queue gets shorter with each import.
 */
export default function ReviewPage() {
  const { transactions, categories, categorize } = useStore();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [learn, setLearn] = useState(true);

  const queue = useMemo(() => reviewQueue(transactions), [transactions]);
  const current = queue[0];

  const grouped = useMemo(() => {
    const active = categories.filter((c) => !c.archived);
    const groups = new Map<string, typeof active>();
    for (const c of active) {
      const list = groups.get(c.grp) ?? [];
      list.push(c);
      groups.set(c.grp, list);
    }
    return Array.from(groups.entries());
  }, [categories]);

  async function pick(categoryId: string) {
    if (!current) return;
    setBusy(true);
    setErr(null);
    try {
      await categorize(current.id, categoryId, { learn });
    } catch (e: any) {
      setErr(e?.message ?? "Could not save that.");
    } finally {
      setBusy(false);
    }
  }

  if (!current) {
    return (
      <div className="space-y-4 pb-6">
        <h1 className="text-xl font-semibold">Review</h1>
        <section className="card text-center">
          <p className="text-3xl">✓</p>
          <p className="mt-2 font-medium text-good">Queue is empty</p>
          <p className="mt-1 text-sm text-muted">
            Everything imported has a category. Import another statement whenever you like.
          </p>
        </section>
      </div>
    );
  }

  const key = ruleKey(current.payee);

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold">Review</h1>
        <span className="text-sm text-muted">{queue.length} left</span>
      </div>

      <section className="card">
        <p className="text-lg font-medium leading-tight">{current.payee || "(no description)"}</p>
        <p className="mt-1 text-sm text-muted">{current.occurred_on}</p>
        <p
          className={`mt-3 text-3xl font-bold ${
            current.amount_cents < 0 ? "text-white" : "text-good"
          }`}
        >
          {formatCents(current.amount_cents)}
        </p>

        <label className="mt-4 flex items-start gap-2 text-sm text-muted">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={learn}
            onChange={(e) => setLearn(e.target.checked)}
          />
          <span>
            Remember this for <span className="font-medium text-white">{key || "this payee"}</span>{" "}
            next time
          </span>
        </label>
      </section>

      <section className="space-y-4">
        {grouped.map(([group, cats]) => (
          <div key={group}>
            <h2 className="mb-2 text-sm font-semibold text-muted">{group}</h2>
            <div className="grid grid-cols-2 gap-2">
              {cats.map((c) => (
                <button
                  key={c.id}
                  className="rounded-xl border border-edge bg-panel px-3 py-3 text-left text-sm active:opacity-60 disabled:opacity-40"
                  disabled={busy}
                  onClick={() => pick(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>

      {err && <p className="text-sm text-bad">{err}</p>}
    </div>
  );
}
