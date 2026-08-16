"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import { ruleKey } from "./csv";
import { monthKey } from "./money";
import type {
  Category,
  Commitment,
  Household,
  Member,
  Rule,
  Transaction,
} from "./types";

/** How much history the app keeps in memory. Trends shows 6; 18 gives headroom. */
const MONTHS_LOADED = 18;

type Store = {
  session: Session | null;
  authReady: boolean;

  household: Household | null;
  members: Member[];
  categories: Category[];
  commitments: Commitment[];
  transactions: Transaction[];
  rules: Rule[];

  loading: boolean;
  error: string | null;

  refresh: () => Promise<void>;
  signOut: () => Promise<void>;

  bootstrapHousehold: (name: string, display: string) => Promise<void>;
  joinHousehold: (code: string, display: string) => Promise<void>;

  categorize: (txnId: string, categoryId: string, opts?: { learn?: boolean }) => Promise<void>;
  saveCommitment: (c: Partial<Commitment> & { id?: string }) => Promise<void>;
  deleteCommitment: (id: string) => Promise<void>;
  setBuffer: (cents: number) => Promise<void>;
};

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useStore must be used inside <StoreProvider>");
  return ctx;
}

function sinceDate(months: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - (months - 1));
  return `${monthKey(d)}-01`;
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [household, setHousehold] = useState<Household | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      setAuthReady(true);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setAuthReady(true);
    });

    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!session) {
      setHousehold(null);
      setMembers([]);
      setCategories([]);
      setCommitments([]);
      setTransactions([]);
      setRules([]);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      // RLS scopes every one of these to the caller's household, so no explicit
      // household filter is needed here.
      const { data: hhs, error: hhErr } = await supabase.from("households").select("*").limit(1);
      if (hhErr) throw hhErr;

      const hh = (hhs?.[0] as Household | undefined) ?? null;
      setHousehold(hh);

      if (!hh) {
        setMembers([]);
        setCategories([]);
        setCommitments([]);
        setTransactions([]);
        setRules([]);
        return;
      }

      const since = sinceDate(MONTHS_LOADED);

      const [mem, cats, coms, txns, rls] = await Promise.all([
        supabase.from("household_members").select("*"),
        supabase.from("categories").select("*").order("sort", { ascending: true }),
        supabase.from("commitments").select("*").order("sort", { ascending: true }),
        supabase
          .from("transactions")
          .select("*")
          .gte("occurred_on", since)
          .order("occurred_on", { ascending: false }),
        supabase.from("rules").select("*"),
      ]);

      const firstErr = [mem, cats, coms, txns, rls].find((r) => r.error)?.error;
      if (firstErr) throw firstErr;

      setMembers((mem.data ?? []) as Member[]);
      setCategories((cats.data ?? []) as Category[]);
      setCommitments((coms.data ?? []) as Commitment[]);
      setTransactions((txns.data ?? []) as Transaction[]);
      setRules((rls.data ?? []) as Rule[]);
    } catch (e: any) {
      setError(e?.message ?? "Could not load your data.");
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (authReady) void refresh();
  }, [authReady, refresh]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setHousehold(null);
  }, []);

  const bootstrapHousehold = useCallback(
    async (name: string, display: string) => {
      const { error: e } = await supabase.rpc("bootstrap_household", {
        p_name: name,
        p_display: display,
      });
      if (e) throw e;
      await refresh();
    },
    [refresh]
  );

  const joinHousehold = useCallback(
    async (code: string, display: string) => {
      const { error: e } = await supabase.rpc("join_household", {
        p_code: code,
        p_display: display,
      });
      if (e) throw e;
      await refresh();
    },
    [refresh]
  );

  /**
   * Categorize one transaction and, by default, teach a rule from it.
   * The rule is keyed on the first 3 normalized words of the payee.
   */
  const categorize = useCallback(
    async (txnId: string, categoryId: string, opts: { learn?: boolean } = {}) => {
      const learn = opts.learn !== false;
      const txn = transactions.find((t) => t.id === txnId);

      // Optimistic — the review queue should feel instant on a phone.
      setTransactions((prev) =>
        prev.map((t) => (t.id === txnId ? { ...t, category_id: categoryId } : t))
      );

      const { error: e } = await supabase
        .from("transactions")
        .update({ category_id: categoryId })
        .eq("id", txnId);

      if (e) {
        setTransactions((prev) =>
          prev.map((t) => (t.id === txnId ? { ...t, category_id: txn?.category_id ?? null } : t))
        );
        throw e;
      }

      if (learn && txn && household) {
        const key = ruleKey(txn.payee);
        if (key) {
          await supabase
            .from("rules")
            .upsert(
              { household_id: household.id, match: key, category_id: categoryId, hits: 1 },
              { onConflict: "household_id,match" }
            );
        }
      }
    },
    [transactions, household]
  );

  const saveCommitment = useCallback(
    async (c: Partial<Commitment> & { id?: string }) => {
      if (!household) throw new Error("No household yet.");
      const payload = { ...c, household_id: household.id };
      const { error: e } = await supabase.from("commitments").upsert(payload);
      if (e) throw e;
      await refresh();
    },
    [household, refresh]
  );

  const deleteCommitment = useCallback(
    async (id: string) => {
      const { error: e } = await supabase.from("commitments").delete().eq("id", id);
      if (e) throw e;
      await refresh();
    },
    [refresh]
  );

  const setBuffer = useCallback(
    async (cents: number) => {
      if (!household) return;
      setHousehold({ ...household, buffer_cents: cents });
      const { error: e } = await supabase
        .from("households")
        .update({ buffer_cents: cents })
        .eq("id", household.id);
      if (e) throw e;
    },
    [household]
  );

  const value = useMemo<Store>(
    () => ({
      session,
      authReady,
      household,
      members,
      categories,
      commitments,
      transactions,
      rules,
      loading,
      error,
      refresh,
      signOut,
      bootstrapHousehold,
      joinHousehold,
      categorize,
      saveCommitment,
      deleteCommitment,
      setBuffer,
    }),
    [
      session,
      authReady,
      household,
      members,
      categories,
      commitments,
      transactions,
      rules,
      loading,
      error,
      refresh,
      signOut,
      bootstrapHousehold,
      joinHousehold,
      categorize,
      saveCommitment,
      deleteCommitment,
      setBuffer,
    ]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
