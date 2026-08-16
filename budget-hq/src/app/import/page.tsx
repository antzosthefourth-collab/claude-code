"use client";

import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { buildRows, guessColumns, parseCsv, ruleKey, type ColumnMap } from "@/lib/csv";
import { formatCents } from "@/lib/money";

const CHUNK = 500;

type Stage = "pick" | "map" | "done";

export default function ImportPage() {
  const { household, rules, refresh } = useStore();

  const [stage, setStage] = useState<Stage>("pick");
  const [filename, setFilename] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [dataRows, setDataRows] = useState<string[][]>([]);
  const [map, setMap] = useState<ColumnMap>({
    date: null,
    payee: null,
    amount: null,
    debit: null,
    credit: null,
  });
  const [hasHeader, setHasHeader] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ inserted: number; skipped: number; total: number } | null>(
    null
  );

  const built = useMemo(() => buildRows(dataRows, map), [dataRows, map]);

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(null);
    const text = await file.text();
    const rows = parseCsv(text);

    if (rows.length === 0) {
      setErr("That file had no rows in it.");
      return;
    }

    setFilename(file.name);
    setHeaders(rows[0]);
    setDataRows(rows.slice(1));
    setMap(guessColumns(rows[0]));
    setHasHeader(true);
    setStage("map");
  }

  function toggleHeader(next: boolean) {
    setHasHeader(next);
    if (next) {
      // Treat row 0 as headers again.
      setDataRows((prev) => prev);
    }
  }

  async function runImport() {
    if (!household) return;
    setBusy(true);
    setErr(null);

    try {
      const rows = built.rows;
      if (rows.length === 0) {
        setErr("Nothing to import — check the column mapping.");
        setBusy(false);
        return;
      }

      // Pull the import_keys already stored across this file's date range, so a
      // re-imported overlapping statement lands as a no-op. The unique index is
      // partial (WHERE import_key IS NOT NULL), which Postgres cannot infer for
      // ON CONFLICT, so the filtering happens here rather than via upsert.
      const dates = rows.map((r) => r.occurred_on).sort();
      const { data: existing, error: exErr } = await supabase
        .from("transactions")
        .select("import_key")
        .gte("occurred_on", dates[0])
        .lte("occurred_on", dates[dates.length - 1])
        .not("import_key", "is", null);
      if (exErr) throw exErr;

      const seen = new Set((existing ?? []).map((r: { import_key: string }) => r.import_key));
      const fresh = rows.filter((r) => !seen.has(r.import_key));
      const skipped = rows.length - fresh.length + built.skipped;

      // Auto-categorize from learned rules before writing.
      const ruleMap = new Map(rules.map((r) => [r.match, r.category_id]));

      const { data: batch, error: batchErr } = await supabase
        .from("import_batches")
        .insert({
          household_id: household.id,
          filename,
          row_count: dataRows.length,
          inserted_count: fresh.length,
          skipped_count: skipped,
        })
        .select("id")
        .single();
      if (batchErr) throw batchErr;

      const payload = fresh.map((r) => ({
        household_id: household.id,
        occurred_on: r.occurred_on,
        amount_cents: r.amount_cents,
        payee: r.payee,
        import_key: r.import_key,
        batch_id: batch.id,
        category_id: ruleMap.get(ruleKey(r.payee)) ?? null,
      }));

      let inserted = 0;
      for (let i = 0; i < payload.length; i += CHUNK) {
        const slice = payload.slice(i, i + CHUNK);
        const { error: insErr } = await supabase.from("transactions").insert(slice);
        if (insErr) throw insErr;
        inserted += slice.length;
      }

      setResult({ inserted, skipped, total: dataRows.length });
      setStage("done");
      await refresh();
    } catch (e: any) {
      setErr(e?.message ?? "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setStage("pick");
    setFilename("");
    setHeaders([]);
    setDataRows([]);
    setResult(null);
    setErr(null);
  }

  return (
    <div className="space-y-4 pb-6">
      <h1 className="text-xl font-semibold">Import a statement</h1>

      {stage === "pick" && (
        <section className="card">
          <p className="mb-4 text-sm text-muted">
            Download a CSV from your bank and pick it here. Importing the same statement twice is
            safe — duplicates are ignored.
          </p>
          <label className="btn-primary block cursor-pointer text-center">
            Choose CSV file
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={onFile} />
          </label>
        </section>
      )}

      {stage === "map" && (
        <>
          <section className="card">
            <p className="truncate text-sm font-medium">{filename}</p>
            <p className="text-sm text-muted">{dataRows.length} rows</p>

            <label className="mt-3 flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={hasHeader}
                onChange={(e) => toggleHeader(e.target.checked)}
              />
              First row is a header
            </label>
          </section>

          <section className="card space-y-3">
            <h2 className="text-sm font-semibold text-muted">Which column is which?</h2>

            <Selector label="Date" headers={headers} value={map.date} onChange={(v) => setMap({ ...map, date: v })} />
            <Selector label="Description" headers={headers} value={map.payee} onChange={(v) => setMap({ ...map, payee: v })} />
            <Selector
              label="Amount (signed)"
              headers={headers}
              value={map.amount}
              onChange={(v) => setMap({ ...map, amount: v, debit: null, credit: null })}
            />

            <p className="pt-1 text-xs text-muted">
              Or, if your bank splits them into two columns:
            </p>
            <Selector
              label="Money out (debit)"
              headers={headers}
              value={map.debit}
              onChange={(v) => setMap({ ...map, debit: v, amount: null })}
            />
            <Selector
              label="Money in (credit)"
              headers={headers}
              value={map.credit}
              onChange={(v) => setMap({ ...map, credit: v, amount: null })}
            />
          </section>

          <section className="card">
            <h2 className="mb-3 text-sm font-semibold text-muted">
              Preview — {built.rows.length} usable
              {built.skipped > 0 && `, ${built.skipped} unreadable`}
            </h2>
            {built.rows.length === 0 ? (
              <p className="text-sm text-bad">
                No rows could be read. Check that the date and amount columns are right.
              </p>
            ) : (
              <ul className="space-y-2">
                {built.rows.slice(0, 6).map((r) => (
                  <li key={r.import_key} className="flex justify-between gap-3 text-sm">
                    <span className="min-w-0">
                      <span className="block truncate">{r.payee || "—"}</span>
                      <span className="text-xs text-muted">{r.occurred_on}</span>
                    </span>
                    <span
                      className={`shrink-0 font-medium ${
                        r.amount_cents < 0 ? "text-white" : "text-good"
                      }`}
                    >
                      {formatCents(r.amount_cents)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="flex gap-3">
            <button className="btn flex-1" onClick={reset} disabled={busy}>
              Cancel
            </button>
            <button
              className="btn-primary flex-1"
              onClick={runImport}
              disabled={busy || built.rows.length === 0}
            >
              {busy ? "Importing…" : `Import ${built.rows.length}`}
            </button>
          </div>
        </>
      )}

      {stage === "done" && result && (
        <section className="card">
          <h2 className="text-lg font-semibold text-good">Imported</h2>
          <ul className="mt-3 space-y-1 text-sm">
            <li className="flex justify-between">
              <span className="text-muted">Added</span>
              <span className="font-medium">{result.inserted}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Already had / unreadable</span>
              <span className="font-medium">{result.skipped}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Rows in file</span>
              <span className="font-medium">{result.total}</span>
            </li>
          </ul>
          <button className="btn-primary mt-4 w-full" onClick={reset}>
            Import another
          </button>
        </section>
      )}

      {err && <p className="text-sm text-bad">{err}</p>}
    </div>
  );
}

function Selector({
  label,
  headers,
  value,
  onChange,
}: {
  label: string;
  headers: string[];
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <select
        className="field"
        value={value === null ? "" : String(value)}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
      >
        <option value="">— none —</option>
        {headers.map((h, i) => (
          <option key={i} value={i}>
            {h || `Column ${i + 1}`}
          </option>
        ))}
      </select>
    </div>
  );
}
