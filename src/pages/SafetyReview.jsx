import useAuthStore from "../stores/useAuthStore";
import { useState } from "react";
import { Link } from "react-router-dom";
import { HiOutlineRefresh, HiOutlineShieldCheck } from "react-icons/hi";
import toast from "react-hot-toast";
import { safetyRequest, useSafety } from "../lib/useSafety";
import { requestCardRefund } from "../lib/payments";
import { reasons } from "../lib/safety";
import { StatementList } from "../components/safety/StatementList";
import OrderProof from "../components/dashboard/OrderProof";
import AdminPaymentsPanel from "../components/safety/AdminPaymentsPanel";

const tabs = {
  reports: "Reports",
  disputes: "Wallet disputes",
  holds: "Listing holds",
  appeals: "Appeals",
  payments: "Payments",
};
function Case({ item, view, reload }) {
  const [action, setAction] = useState(""),
    [note, setNote] = useState("");
  const [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState(false);
  const dispute = item.dispute;
  const amount = Number(item.amount).toFixed(2);
  const appeal = view === "appeals";
  const choices = appeal
    ? { lift: "Restore account", uphold: "Uphold suspension" }
    : dispute
      ? {
          refund: "Refund buyer $" + amount,
          ...(item.proof_path ? { release: "Pay seller $" + amount } : {}),
        }
      : view === "holds"
        ? { restored: "Lift listing hold" }
        : {
            ...(item.kind === "listing" ? { held: "Put listing on hold" } : {}),
            suspend: "Suspend account",
            reviewed: "Close after review",
            dismissed: "Dismiss report",
          };
  async function submit(e) {
    e.preventDefault();
    if (pending || !action || note.trim().length < 10) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setPending(true);
    const args = { p_action: action, p_note: note.trim() };
    let result;
    if (dispute && action === "refund" && item.payment_method === "card") {
      try {
        await requestCardRefund({
          orderId: item.id,
          kind: "dispute_refund",
          reason: note.trim(),
          seenStatements: dispute.statements.length,
        });
        result = { data: true };
      } catch (err) {
        result = { error: err?.message || "Stripe card refund failed." };
      }
    } else {
      result = appeal
        ? await safetyRequest("decide_appeal", {
            p_id: item.id,
            p_lift: action === "lift",
            p_note: note.trim(),
          })
        : dispute
          ? await safetyRequest("resolve_wallet_dispute", {
              ...args,
              p_order: item.id,
              p_seen: dispute.statements.length,
            })
          : await safetyRequest("review_safety_report", { ...args, p_id: item.id });
    }
    setPending(false);
    if (result.error) {
      setError(result.error);
      setConfirm(false);
      return;
    }
    toast.success("Decision recorded");
    reload();
  }
  return (
    <article className="glass-card p-5 sm:p-6 text-sm space-y-4 break-words">
      <div className="flex justify-between gap-3 flex-wrap text-xs text-text-secondary">
        <span className="text-amber-300 font-semibold uppercase tracking-wide">
          {appeal ? "Appeal" : dispute ? "Order" : "Report"} #{item.id.slice(0, 8)} &middot;{" "}
          {dispute
            ? "$" +
              amount +
              " USD" +
              (item.payment_method === "card" ? " · Card" : " · Wallet") +
              (item.payment_mode === "sandbox" ? " (Sandbox)" : "")
            : item.kind}
        </span>
        <span>{new Date(item.created_at).toLocaleString()}</span>
      </div>
      <h2 className="text-lg font-bold">
        {appeal ? "Suspension appeal" : item.label || "Order listing unavailable"}
      </h2>
      {appeal ? (
        <div className="space-y-3">
          <p className="text-text-secondary text-xs">Account {item.subject}</p>
          <h3 className="text-amber-200">Original decision</h3>
          <p className="whitespace-pre-wrap">{item.explanation}</p>
          <h3 className="text-violet-200">Account holder's appeal</h3>
          <p className="whitespace-pre-wrap">{item.appeal}</p>
        </div>
      ) : dispute ? (
        <div className="space-y-4">
          {item.package_details && <p>{item.package_details}</p>}
          <StatementList dispute={dispute} />
          {item.delivery_note && (
            <p className="whitespace-pre-wrap">
              Delivery note &middot; {item.delivery_note}
            </p>
          )}
          {item.proof_path ? (
            <OrderProof order={item} />
          ) : (
            <p className="text-amber-200">
              No delivery proof. Release to the seller is unavailable.
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="text-text-muted text-xs">Account {item.subject}</p>
          {view === "reports" && (
            <div className="rounded-xl border border-white/10 p-3 text-xs">
              <h3 className="font-semibold mb-2">Account history</h3>
              <div className="grid grid-cols-3 gap-2">
                {[
                  [item.reporters, "Reporters in 30 days"],
                  [item.disputed, "Open seller disputes"],
                  [item.completed, "Completed sales"],
                ].map(([n, label]) => (
                  <div key={label}>
                    <strong className="block text-xl">{n}</strong>
                    <span className="text-text-secondary">{label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-text-secondary">
                Check the evidence before acting. Reports can be mistaken or coordinated.
              </p>
            </div>
          )}
          <div className="bg-black/20 rounded-xl p-4">
            <h3 className="text-amber-200 font-medium mb-2">{reasons[item.reason]}</h3>
            <p className="whitespace-pre-wrap">{item.details}</p>
          </div>
          {item.snapshot && (
            <details>
              <summary className="cursor-pointer text-violet-200">
                Reported {item.kind} content
              </summary>
              <p className="mt-2 whitespace-pre-wrap">{item.snapshot}</p>
            </details>
          )}
          {item.kind === "listing" && view === "reports" && (
            <Link
              className="inline-block text-amber-300"
              to={"/listing/" + item.target}
              target="_blank"
              rel="noopener noreferrer"
            >
              Inspect current listing &rarr;
            </Link>
          )}
          {item.decision && <p>Hold reason &middot; {item.decision}</p>}
        </>
      )}
      <form onSubmit={submit} className="border-t border-white/10 pt-4 space-y-4">
        <label className="block">
          Decision
          <select
            required
            disabled={confirm}
            className="safety-input"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              if (action === "suspend" || e.target.value === "suspend") setNote("");
            }}
          >
            <option value="" disabled>
              Choose an action
            </option>
            {Object.entries(choices).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          {appeal || action === "suspend"
            ? "Explanation shared with the account holder. Omit reporter details."
            : dispute
              ? "Explanation shared with buyer and seller"
              : "Private review note"}
          <textarea
            disabled={confirm}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="safety-input"
            required
            minLength={10}
            maxLength={1000}
            placeholder="Explain the evidence behind this decision."
          />
        </label>
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        {confirm && (
          <p role="alert" className="p-3 rounded-xl bg-amber-400/10 text-amber-200">
            {choices[action]}?{" "}
            {dispute
              ? "This moves the full USD wallet payment immediately and closes the dispute."
              : "This decision will be recorded."}
          </p>
        )}
        <div className="flex items-center gap-4">
          <button
            className="btn-gold text-xs disabled:opacity-50"
            disabled={pending || !action || note.trim().length < 10}
          >
            {pending ? "Saving..." : confirm ? "Confirm decision" : "Review decision"}
          </button>
          {confirm && (
            <button type="button" disabled={pending} onClick={() => setConfirm(false)}>
              Go back
            </button>
          )}
        </div>
      </form>
    </article>
  );
}

export default function SafetyReview() {
  const assurance = useAuthStore((s) => s.assurance);
  if (assurance?.level !== "aal2" || !assurance.factors.length)
    return (
      <section className="glass-card p-6 mx-auto my-10 max-w-lg space-y-3">
        <h1 className="font-bold text-xl">Verify staff access</h1>
        <p>Set up an authenticator and complete two-factor sign-in to review cases.</p>
        <Link className="btn-gold" to="/dashboard/settings">
          Open account security
        </Link>
      </section>
    );
  return <Queue />;
}
function Queue() {
  const [view, setView] = useState("reports"),
    [offset, setOffset] = useState(0);
  const { data, error, loading, reload } = useSafety(
    view === "payments" ? "" : "safety_queue",
    {
      p_view: view,
      p_offset: offset,
    },
  );
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 space-y-5">
      <Link to="/safety" className="text-sm text-text-muted">
        &larr; Trust and safety
      </Link>
      <div className="flex justify-between gap-3 items-center">
        <h1 className="text-3xl font-bold font-display">Review queue</h1>
        {view !== "payments" && (
          <button
            onClick={reload}
            className="inline-flex items-center gap-1 text-sm text-amber-300"
          >
            <HiOutlineRefresh />
            Refresh
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={view === key}
            onClick={() => {
              setView(key);
              setOffset(0);
            }}
            className="text-xs sm:text-sm py-2.5 px-3 rounded-xl bg-white/5 aria-pressed:bg-amber-400 aria-pressed:text-black font-semibold"
          >
            {label}
          </button>
        ))}
      </div>
      {view === "payments" ? (
        <AdminPaymentsPanel />
      ) : loading ? (
        <p role="status">Loading cases...</p>
      ) : error ? (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      ) : data.length === 0 ? (
        <p className="glass-card p-8 text-center">
          <HiOutlineShieldCheck className="size-8 text-emerald-300 mx-auto mb-3" />
          No cases on this page.
        </p>
      ) : (
        data
          .slice(0, 10)
          .map((item) => <Case key={item.id} item={item} view={view} reload={reload} />)
      )}
      {view !== "payments" && (
        <div className="flex justify-between text-sm text-amber-300">
          {offset > 0 && (
            <button onClick={() => setOffset(offset - 10)}>Previous cases</button>
          )}
          {data?.length > 10 && (
            <button onClick={() => setOffset(offset + 10)}>More cases</button>
          )}
        </div>
      )}
    </div>
  );
}
