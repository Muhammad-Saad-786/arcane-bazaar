import { useState } from "react";
import { useSafety, safetyRequest } from "../../lib/useSafety";
import useAuthStore from "../../stores/useAuthStore";

export default function Appeal() {
  const { user, fetchProfile, signOut } = useAuthStore();
  const { data, error, loading, reload } = useSafety("account_appeal", {});
  const [body, setBody] = useState(""),
    [issue, setIssue] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (busy || body.trim().length < 10) return;
    setBusy(true);
    const result = await safetyRequest("account_appeal", { p_body: body.trim() });
    setBusy(false);
    setIssue(result.error || "");
    if (!result.error) {
      setBody("");
      reload();
    }
  }
  return (
    <section className="glass-card p-6 space-y-4 text-sm">
      <h2 className="text-xl font-bold text-amber-200">Account suspended</h2>
      {loading ? (
        <p role="status">Checking your case...</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : data.explanation ? (
        <>
          <p className="whitespace-pre-wrap break-words">{data.explanation}</p>
          {data.decision ? (
            <p className="text-amber-200 break-words">Appeal reviewed. {data.decision}</p>
          ) : data.submitted ? (
            <p role="status">
              Your appeal is waiting for a different administrator to review it.
            </p>
          ) : (
            <form className="space-y-3" onSubmit={submit}>
              <label className="block">
                Request a second review
                <textarea
                  className="safety-input"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={4}
                  minLength={10}
                  maxLength={1500}
                  required
                  placeholder="Describe why the decision should change. Leave out credentials and personal information."
                />
              </label>
              <p className="text-text-muted text-xs">
                You can submit one appeal per suspension. Use 10 to 1,500 characters.
              </p>
              {issue && (
                <p role="alert" className="text-rose-300">
                  {issue}
                </p>
              )}
              <button
                className="btn-gold disabled:opacity-50"
                disabled={busy || body.trim().length < 10}
              >
                {busy ? "Submitting..." : "Submit appeal"}
              </button>
            </form>
          )}
        </>
      ) : (
        <p>This restriction requires a separate account support review.</p>
      )}
      <div className="flex gap-5 text-amber-300">
        <button
          onClick={async () => {
            await fetchProfile(user.id);
            reload();
          }}
        >
          Refresh status
        </button>
        <button onClick={signOut}>Sign out</button>
      </div>
    </section>
  );
}
