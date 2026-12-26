import { useState } from "react";
import { verifyCode } from "../../lib/assurance";
import { supabase } from "../../lib/supabase";

export default function CodeForm({
  id,
  onVerified,
  action = "Verify code",
  disabled = false,
}) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (pending || disabled || code.length !== 6) return;
    setPending(true);
    setError("");
    try {
      const valid = await verifyCode(supabase.auth.mfa, id, code);
      if (valid) {
        await supabase.auth.getSession();
        await onVerified();
      } else {
        setError("Code rejected. Check the device time and use the next code.");
      }
    } catch {
      setError("Verification could not finish. Check your connection and try again.");
    } finally {
      setCode("");
      setPending(false);
    }
  }
  return (
    <form onSubmit={submit} className="space-y-3 max-w-sm">
      <label className="block text-sm text-white">
        Six-digit authenticator code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          placeholder="000000"
          required
          disabled={pending || disabled}
          className="safety-input tracking-[0.35em] font-mono text-center"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
      <button
        className="btn-gold w-full justify-center disabled:opacity-50"
        disabled={pending || disabled || code.length !== 6}
      >
        {pending ? "Checking..." : action}
      </button>
    </form>
  );
}
