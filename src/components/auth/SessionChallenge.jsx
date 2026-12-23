import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import useAuthStore from "../../stores/useAuthStore";
import CodeForm from "./CodeForm";
export default function SessionChallenge() {
  const { assurance, checkSession, signOut } = useAuthStore();
  const [selected, select] = useState("");
  const factors = assurance.factors || [];
  const id = factors.find((f) => f.id === selected)?.id || factors[0]?.id;
  return (
    <main className="min-h-screen grid place-items-center px-4">
      <div className="glass-card p-6 sm:p-8 w-full max-w-md space-y-5">
        <ShieldCheck className="size-10 text-amber-300" />
        <h1 className="font-display font-bold text-2xl">
          {assurance.error ? "Session check unavailable" : "Verify your sign-in"}
        </h1>
        {id ? (
          <>
            <p className="text-sm text-text-secondary">
              Enter the current code from your authenticator app to continue to Arcane
              Bazaar.
            </p>
            {factors.length > 1 && (
              <select
                aria-label="Authenticator"
                value={id}
                className="safety-input"
                onChange={(e) => select(e.target.value)}
              >
                {factors.map((f, i) => (
                  <option key={f.id} value={f.id}>
                    {f.name || "Authenticator " + (i + 1)}
                  </option>
                ))}
              </select>
            )}
            <CodeForm key={id} id={id} onVerified={checkSession} />
          </>
        ) : (
          <p role="alert" className="text-sm text-text-secondary">
            {assurance.error
              ? "Check your connection before retrying."
              : "This account requires a different verification method. Contact account support for recovery."}
          </p>
        )}
        <div className="flex justify-between text-sm">
          <button className="text-amber-300" onClick={checkSession}>
            Check again
          </button>
          <button onClick={signOut}>Sign out</button>
        </div>
      </div>
    </main>
  );
}
