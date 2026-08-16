"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useStore } from "@/lib/store";

const NAV = [
  { href: "/", label: "Home", icon: "◎" },
  { href: "/import", label: "Import", icon: "↧" },
  { href: "/review", label: "Review", icon: "✓" },
  { href: "/trends", label: "Trends", icon: "◔" },
  { href: "/setup", label: "Setup", icon: "⚙" },
];

export default function Shell({ children }: { children: ReactNode }) {
  const { session, authReady, household, loading } = useStore();

  if (!authReady) return <Splash>Starting…</Splash>;
  if (!session) return <SignIn />;
  if (!household) return <Onboarding />;

  return (
    <>
      <main className="mx-auto w-full max-w-md px-4 pt-6">{children}</main>
      {loading && (
        <div className="pointer-events-none fixed left-0 right-0 top-0 h-0.5 animate-pulse bg-accent" />
      )}
      <Nav />
    </>
  );
}

function Nav() {
  const pathname = usePathname();
  return (
    <nav className="fixed bottom-0 left-0 right-0 border-t border-edge bg-panel/95 backdrop-blur">
      <div
        className="mx-auto flex w-full max-w-md justify-between px-2 pt-2"
        style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom))" }}
      >
        {NAV.map((item) => {
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1 text-[11px] ${
                active ? "text-accent" : "text-muted"
              }`}
            >
              <span className="text-lg leading-none">{item.icon}</span>
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function Splash({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-6 text-muted">{children}</div>
  );
}

/**
 * Email OTP sign-in. The app asks for a 6-digit code, so the Supabase
 * Magic Link email template MUST contain {{ .Token }} — the stock template only
 * has {{ .ConfirmationURL }}, which would leave this screen waiting forever.
 */
function SignIn() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (error) setErr(error.message);
    else setSent(true);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: code.trim(),
      type: "email",
    });
    setBusy(false);
    if (error) setErr(error.message);
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6">
      <h1 className="text-3xl font-bold">Budget HQ</h1>
      <p className="mb-8 mt-2 text-muted">
        How much does gig work have to cover this month?
      </p>

      {!sent ? (
        <form onSubmit={sendCode} className="space-y-3">
          <div>
            <label className="label" htmlFor="email">
              Your email
            </label>
            <input
              id="email"
              className="field"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <button className="btn-primary w-full" disabled={busy || !email.trim()}>
            {busy ? "Sending…" : "Send me a code"}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} className="space-y-3">
          <div>
            <label className="label" htmlFor="code">
              6-digit code sent to {email}
            </label>
            <input
              id="code"
              className="field text-center text-2xl tracking-[0.4em]"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="000000"
            />
          </div>
          <button className="btn-primary w-full" disabled={busy || code.length < 6}>
            {busy ? "Checking…" : "Sign in"}
          </button>
          <button
            type="button"
            className="w-full py-2 text-sm text-muted"
            onClick={() => {
              setSent(false);
              setCode("");
            }}
          >
            Use a different email
          </button>
        </form>
      )}

      {err && <p className="mt-4 text-sm text-bad">{err}</p>}
    </div>
  );
}

/** Signed in, but not in a household yet: create one or join with a code. */
function Onboarding() {
  const { bootstrapHousehold, joinHousehold, signOut } = useStore();
  const [mode, setMode] = useState<"pick" | "create" | "join">("pick");
  const [display, setDisplay] = useState("");
  const [name, setName] = useState("Our household");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e: any) {
      setErr(e?.message ?? "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6">
      {mode === "pick" && (
        <>
          <h1 className="text-2xl font-bold">Set up Budget HQ</h1>
          <p className="mb-8 mt-2 text-muted">
            One of you starts the household. The other joins with the code.
          </p>
          <div className="space-y-3">
            <button className="btn-primary w-full" onClick={() => setMode("create")}>
              Start fresh
            </button>
            <button className="btn w-full" onClick={() => setMode("join")}>
              Join with a code
            </button>
          </div>
        </>
      )}

      {mode === "create" && (
        <>
          <h1 className="text-2xl font-bold">Start a household</h1>
          <div className="mt-6 space-y-3">
            <div>
              <label className="label">Household name</label>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label">Your name</label>
              <input
                className="field"
                value={display}
                onChange={(e) => setDisplay(e.target.value)}
                placeholder="Tony"
              />
            </div>
            <button
              className="btn-primary w-full"
              disabled={busy || !display.trim() || !name.trim()}
              onClick={() => run(() => bootstrapHousehold(name.trim(), display.trim()))}
            >
              {busy ? "Creating…" : "Create household"}
            </button>
          </div>
        </>
      )}

      {mode === "join" && (
        <>
          <h1 className="text-2xl font-bold">Join a household</h1>
          <div className="mt-6 space-y-3">
            <div>
              <label className="label">Join code</label>
              <input
                className="field text-center text-xl uppercase tracking-[0.3em]"
                value={code}
                maxLength={6}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ABC123"
              />
            </div>
            <div>
              <label className="label">Your name</label>
              <input
                className="field"
                value={display}
                onChange={(e) => setDisplay(e.target.value)}
                placeholder="Becca"
              />
            </div>
            <button
              className="btn-primary w-full"
              disabled={busy || code.length < 6 || !display.trim()}
              onClick={() => run(() => joinHousehold(code.trim(), display.trim()))}
            >
              {busy ? "Joining…" : "Join"}
            </button>
          </div>
        </>
      )}

      {err && <p className="mt-4 text-sm text-bad">{err}</p>}

      <div className="mt-8 flex justify-between text-sm text-muted">
        {mode !== "pick" ? (
          <button onClick={() => setMode("pick")}>← Back</button>
        ) : (
          <span />
        )}
        <button onClick={() => void signOut()}>Sign out</button>
      </div>
    </div>
  );
}
