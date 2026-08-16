"use client";

import { useState } from "react";
import { useStore } from "@/lib/store";
import { CADENCES, formatCents, parseMoney, perMonth, type Cadence } from "@/lib/money";
import type { Commitment } from "@/lib/types";

export default function SetupPage() {
  const { household, members, commitments, signOut } = useStore();

  const bills = commitments.filter((c) => c.kind === "expense");
  const income = commitments.filter((c) => c.kind === "income");

  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-xl font-semibold">Setup</h1>

      <section className="card">
        <h2 className="text-sm font-semibold text-muted">Join code</h2>
        <p className="mt-2 text-3xl font-bold tracking-[0.3em]">{household?.join_code}</p>
        <p className="mt-2 text-sm text-muted">
          Your partner signs in with their own email, then taps “Join with a code” and enters this.
        </p>
        {members.length > 0 && (
          <p className="mt-3 text-sm text-muted">
            In this household: {members.map((m) => m.display_name).join(", ")}
          </p>
        )}
      </section>

      <CommitmentSection
        title="Must pay"
        blurb="Rent or mortgage, car, insurance, utilities, phone, groceries, gas. Enter the real cadence — yearly and weekly normalize to monthly automatically."
        kind="expense"
        items={bills}
      />

      <CommitmentSection
        title="Fixed income"
        blurb="Salary only. Gig income is measured from your imported transactions, not declared here."
        kind="income"
        items={income}
      />

      <BufferCard />

      <section className="card">
        <button className="btn w-full" onClick={() => void signOut()}>
          Sign out
        </button>
      </section>
    </div>
  );
}

function CommitmentSection({
  title,
  blurb,
  kind,
  items,
}: {
  title: string;
  blurb: string;
  kind: "expense" | "income";
  items: Commitment[];
}) {
  const { saveCommitment, deleteCommitment } = useStore();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const monthlyTotal = items
    .filter((c) => c.status === "active")
    .reduce((sum, c) => sum + perMonth(Math.abs(c.amount_cents), c.cadence), 0);

  async function save(draft: Draft, id?: string) {
    setErr(null);
    const cents = parseMoney(draft.amount);
    if (!draft.label.trim() || cents === null) {
      setErr("Give it a name and an amount.");
      return;
    }
    try {
      await saveCommitment({
        ...(id ? { id } : {}),
        label: draft.label.trim(),
        kind,
        amount_cents: Math.abs(cents),
        cadence: draft.cadence,
        status: "active",
      });
      setAdding(false);
      setEditing(null);
    } catch (e: any) {
      setErr(e?.message ?? "Could not save that.");
    }
  }

  return (
    <section className="card">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-muted">{title}</h2>
        <span className="text-sm font-semibold">{formatCents(monthlyTotal)}/mo</span>
      </div>
      <p className="mt-1 text-xs text-muted">{blurb}</p>

      <ul className="mt-3 space-y-2">
        {items.map((c) =>
          editing === c.id ? (
            <li key={c.id}>
              <CommitmentForm
                initial={{
                  label: c.label,
                  amount: (c.amount_cents / 100).toFixed(2),
                  cadence: c.cadence,
                }}
                onCancel={() => setEditing(null)}
                onSave={(d) => save(d, c.id)}
                onDelete={() => deleteCommitment(c.id)}
              />
            </li>
          ) : (
            <li key={c.id} className="flex items-center justify-between gap-2 text-sm">
              <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(c.id)}>
                <span className="block truncate">{c.label}</span>
                <span className="text-xs text-muted">
                  {formatCents(c.amount_cents)} {c.cadence}
                  {c.cadence !== "monthly" &&
                    ` → ${formatCents(perMonth(c.amount_cents, c.cadence))}/mo`}
                </span>
              </button>
              <span className="shrink-0 text-muted">›</span>
            </li>
          )
        )}
      </ul>

      {adding ? (
        <div className="mt-3">
          <CommitmentForm
            initial={{ label: "", amount: "", cadence: "monthly" }}
            onCancel={() => setAdding(false)}
            onSave={(d) => save(d)}
          />
        </div>
      ) : (
        <button className="btn mt-3 w-full" onClick={() => setAdding(true)}>
          Add {kind === "income" ? "income" : "a bill"}
        </button>
      )}

      {err && <p className="mt-2 text-sm text-bad">{err}</p>}
    </section>
  );
}

type Draft = { label: string; amount: string; cadence: Cadence };

function CommitmentForm({
  initial,
  onSave,
  onCancel,
  onDelete,
}: {
  initial: Draft;
  onSave: (d: Draft) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);

  return (
    <div className="space-y-2 rounded-xl border border-edge p-3">
      <input
        className="field"
        placeholder="Name (Mortgage, Salary…)"
        value={draft.label}
        onChange={(e) => setDraft({ ...draft, label: e.target.value })}
      />
      <div className="flex gap-2">
        <input
          className="field flex-1"
          inputMode="decimal"
          placeholder="0.00"
          value={draft.amount}
          onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
        />
        <select
          className="field flex-1"
          value={draft.cadence}
          onChange={(e) => setDraft({ ...draft, cadence: e.target.value as Cadence })}
        >
          {CADENCES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-2">
        <button className="btn flex-1" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn-primary flex-1" onClick={() => onSave(draft)}>
          Save
        </button>
      </div>
      {onDelete && (
        <button className="w-full py-1 text-sm text-bad" onClick={onDelete}>
          Delete
        </button>
      )}
    </div>
  );
}

/** The "unexpected spending" cushion folded into monthly obligations. */
function BufferCard() {
  const { household, setBuffer } = useStore();
  const [value, setValue] = useState(((household?.buffer_cents ?? 0) / 100).toFixed(2));
  const [saved, setSaved] = useState(false);

  async function commit() {
    const cents = parseMoney(value);
    if (cents === null) return;
    await setBuffer(Math.abs(cents));
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <section className="card">
      <h2 className="text-sm font-semibold text-muted">Unexpected spending</h2>
      <p className="mt-1 text-xs text-muted">
        A monthly cushion for things that don&apos;t fit anywhere. Counted as an obligation.
      </p>
      <div className="mt-3 flex gap-2">
        <input
          className="field flex-1"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
        />
        <button className="btn" onClick={commit}>
          {saved ? "Saved" : "Save"}
        </button>
      </div>
    </section>
  );
}
