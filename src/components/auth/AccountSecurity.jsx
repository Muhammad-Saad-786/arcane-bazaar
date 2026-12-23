import { useState } from "react";
import { ShieldCheck, Smartphone, Monitor } from "lucide-react";
import toast from "react-hot-toast";
import { supabase } from "../../lib/supabase";
import useAuthStore from "../../stores/useAuthStore";
import { useSafety } from "../../lib/useSafety";
import CodeForm from "./CodeForm";
import Button from "../ui/Button";
import GlassCard from "../ui/GlassCard";

function Authenticator() {
  const { assurance, checkSession } = useAuthStore();
  const [setup, setSetup] = useState(null),
    [removing, remove] = useState(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const factors = assurance.factors;
  async function start() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        issuer: "Arcane Bazaar",
        friendlyName: "Arcane Bazaar " + crypto.randomUUID().slice(0, 6),
      });
      if (error || !data?.totp?.qr_code) throw error;
      setSetup({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    } catch {
      setError(
        "Could not start setup. Check your connection or the project's authenticator settings.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function discard(id, verified) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
      if (error) throw error;
      setSetup(null);
      remove(null);
      if (verified) {
        await supabase.auth.refreshSession();
        await checkSession();
        toast.success("Authenticator removed");
      }
    } catch {
      setError("Removal could not be confirmed. Refresh your settings to check.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="pb-6 border-b border-white/10 space-y-4">
      <div className="flex gap-3 items-start">
        <Smartphone className="size-6 shrink-0 text-amber-300" />
        <div className="grow">
          <div className="flex gap-2 flex-wrap items-center">
            <h3 className="font-semibold">Two-factor authentication</h3>
            <span
              className={
                factors.length ? "text-emerald-300 text-xs" : "text-text-muted text-xs"
              }
            >
              {factors.length ? "On" : "Off"}
            </span>
          </div>
          <p className="text-sm text-text-secondary mt-1">
            Use an authenticator app when signing in. Wallet and staff actions use the
            verified session.
          </p>
        </div>
      </div>
      {factors.map((f, i) => (
        <div key={f.id} className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 justify-between rounded-xl bg-black/20 p-3 text-sm">
            <span className="break-all">{f.name || "Authenticator " + (i + 1)}</span>
            <button
              className="text-rose-300"
              disabled={!!setup || busy}
              onClick={() => {
                remove(f.id);
                setError("");
              }}
            >
              Remove
            </button>
          </div>
          {removing === f.id && (
            <>
              <p className="text-sm text-amber-200">
                Enter a fresh code to remove this app. Removing your last authenticator
                turns off two-factor sign-in and restricts staff access.
              </p>
              <CodeForm
                id={f.id}
                action="Confirm removal"
                onVerified={() => discard(f.id, true)}
              />
              <button className="text-sm" onClick={() => remove(null)} disabled={busy}>
                Cancel
              </button>
            </>
          )}
        </div>
      ))}
      {setup ? (
        <div className="space-y-4 rounded-xl border border-white/10 bg-black/15 p-4">
          <p className="text-sm leading-relaxed">
            Scan this QR code in your authenticator app. Keep the setup key private and make
            sure you can recover the app if you lose your phone.
          </p>
          <img
            className="size-48 max-w-full bg-white rounded-xl p-2 mx-auto"
            src={setup.qr}
            alt="Authenticator setup QR code"
          />
          <details className="text-sm text-amber-200">
            <summary className="cursor-pointer">Enter a setup key instead</summary>
            <code className="block text-white select-all break-all py-3">
              {setup.secret}
            </code>
          </details>
          <CodeForm
            id={setup.id}
            disabled={busy}
            action="Enable authenticator"
            onVerified={async () => {
              setSetup(null);
              await checkSession();
              toast.success("Authenticator verified");
            }}
          />
          <button
            type="button"
            onClick={() => discard(setup.id, false)}
            className="text-sm text-text-secondary"
            disabled={busy}
          >
            Cancel setup
          </button>
        </div>
      ) : (
        !removing &&
        factors.length < 2 && (
          <Button size="sm" variant="gold" onClick={start} disabled={busy}>
            {busy
              ? "Starting..."
              : factors.length
                ? "Add backup authenticator"
                : "Set up authenticator"}
          </Button>
        )
      )}
      {error && (
        <p role="alert" className="text-rose-300 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
function SessionList() {
  const { data, error, loading, reload } = useSafety("account_activity", {});
  const [busy, setBusy] = useState(false);
  async function end(scope) {
    const others = scope === "others";
    if (
      !window.confirm(
        others
          ? "Sign out other sessions and keep this one?"
          : "Sign out everywhere, including this session?",
      )
    )
      return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.signOut({ scope });
      if (error) throw error;
      toast.success(others ? "Other sessions signed out" : "Signed out everywhere");
      if (others) reload();
    } catch {
      toast.error("Sign-out could not be confirmed. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Recent sign-ins</h3>
        <button className="text-xs text-amber-300" onClick={reload} disabled={loading}>
          Refresh
        </button>
      </div>
      <p className="text-sm text-text-secondary">
        We flag unfamiliar browser and device combinations. If you don't recognize one, sign
        out other sessions and change your password.
      </p>
      {loading ? (
        <p role="status">Checking sessions...</p>
      ) : error ? (
        <p role="alert" className="text-sm text-amber-200">
          {error}
        </p>
      ) : (
        <ul className="max-h-72 overflow-y-auto divide-y divide-white/10">
          {data.map((s, i) => (
            <li key={i} className="flex items-center gap-3 py-3">
              <Monitor className="size-5 text-violet-300 shrink-0" />
              <div className="grow">
                <p className="text-sm">{s.device}</p>
                <p className="text-xs text-text-muted">
                  {new Date(s.started).toLocaleString()}
                </p>
                {s.unfamiliar && (
                  <span className="text-amber-300 text-xs">New combination</span>
                )}
              </div>
              <span
                className={
                  "text-xs " + (s.current ? "text-emerald-300" : "text-text-secondary")
                }
              >
                {s.current ? "This session" : s.active ? "Open" : "Ended"}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => end("others")}>
          Sign out other sessions
        </Button>
        <Button size="sm" variant="danger" disabled={busy} onClick={() => end("global")}>
          Sign out everywhere
        </Button>
      </div>
      <p className="text-xs text-text-muted">
        Some services may accept an existing access token until it expires.
      </p>
    </section>
  );
}
export default function AccountSecurity() {
  return (
    <GlassCard className="p-5 sm:p-6 space-y-6" id="security">
      <h2 className="text-lg font-semibold flex items-center gap-2">
        <ShieldCheck className="size-5 text-amber-300" />
        Account security
      </h2>
      <Authenticator />
      <SessionList />
    </GlassCard>
  );
}
