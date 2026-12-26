import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { getAdminPaymentView, runAdminPaymentAction } from "../../lib/payments";

const subTabs = [
  ["overview", "Balances"],
  ["transactions", "Transactions & Refunds"],
  ["fraud", "Fraud Alerts"],
  ["chargebacks", "Chargebacks"],
  ["reconciliation", "Reconciliation"],
  ["emails", "Email Log"],
];

function money(val) {
  return "$" + Number(val || 0).toFixed(2);
}

export default function AdminPaymentsPanel() {
  const [subView, setSubView] = useState("overview");
  const [modeFilter, setModeFilter] = useState("all");
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ loading: true, error: "", payload: null });

  const [refundOrderId, setRefundOrderId] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [busyId, setBusyId] = useState("");
  const [notes, setNotes] = useState({});

  useEffect(() => {
    let active = true;
    getAdminPaymentView({
      view: subView,
      mode: modeFilter === "all" ? "" : modeFilter,
    })
      .then((payload) => {
        if (active) setState({ loading: false, error: "", payload });
      })
      .catch((err) => {
        if (active)
          setState({
            loading: false,
            error: err?.message || "Unable to load admin payment data.",
            payload: null,
          });
      });
    return () => {
      active = false;
    };
  }, [subView, modeFilter, revision]);

  const reload = () => setRevision((n) => n + 1);

  async function handleFraudDecision(alertId, decision) {
    const note = (notes[alertId] || "").trim();
    if (note.length < 10) {
      toast.error("Enter a review note of at least 10 characters.");
      return;
    }
    setBusyId(alertId);
    try {
      await runAdminPaymentAction({
        action: "review_fraud_alert",
        alertId,
        decision,
        note,
      });
      toast.success("Fraud alert updated.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to update fraud alert.");
    } finally {
      setBusyId("");
    }
  }

  async function handleSubmitEvidence(disputeId) {
    const evidenceText = (notes[disputeId] || "").trim();
    if (evidenceText.length < 20) {
      toast.error("Provide at least 20 characters of dispute evidence.");
      return;
    }
    setBusyId(disputeId);
    try {
      await runAdminPaymentAction({
        action: "submit_chargeback_evidence",
        disputeId,
        evidenceText,
      });
      toast.success("Evidence submitted to Stripe.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to submit dispute evidence.");
    } finally {
      setBusyId("");
    }
  }

  async function handleReconcileSession(sessionId) {
    setBusyId(sessionId);
    try {
      await runAdminPaymentAction({ action: "reconcile_session", sessionId });
      toast.success("Session reconciled with Stripe.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Reconciliation failed.");
    } finally {
      setBusyId("");
    }
  }

  async function handleAdminRefund(e) {
    e.preventDefault();
    if (refundReason.trim().length < 10 || !refundOrderId.trim()) {
      toast.error("Enter a valid Order UUID and explanation (10+ characters).");
      return;
    }
    setBusyId("admin-refund");
    try {
      const res = await runAdminPaymentAction({
        action: "issue_admin_refund",
        orderId: refundOrderId.trim(),
        reason: refundReason.trim(),
      });
      toast.success(`Stripe refund issued (${res?.refundId || "ok"}).`);
      setRefundOrderId("");
      setRefundReason("");
      reload();
    } catch (err) {
      toast.error(err?.message || "Admin refund failed.");
    } finally {
      setBusyId("");
    }
  }

  const data = state.payload?.data || {};

  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {subTabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubView(key)}
              className={`text-xs py-1.5 px-2.5 rounded-lg font-semibold ${
                subView === key
                  ? "bg-amber-400/20 text-amber-300 border border-amber-400/40"
                  : "bg-white/5 text-text-secondary hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          aria-label="Payment environment filter"
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          className="bg-[#141319] border border-white/15 rounded-lg px-2.5 py-1 text-xs text-white"
        >
          <option value="all">All environments</option>
          <option value="sandbox">Sandbox only</option>
          <option value="live">Production only</option>
        </select>
      </div>

      {state.loading ? (
        <p role="status" className="text-text-secondary">
          Loading payment monitor...
        </p>
      ) : state.error ? (
        <p role="alert" className="glass-card p-4 text-amber-200">
          {state.error}
        </p>
      ) : subView === "overview" ? (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="glass-card p-5 space-y-2">
              <h2 className="font-bold text-emerald-300 text-xs uppercase tracking-wider">
                Production (Live) Balances
              </h2>
              <div className="flex justify-between">
                <span className="text-text-secondary">User Wallets</span>
                <strong>{money(data.balances?.live_wallet_total)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Held in Escrow</span>
                <strong>{money(data.balances?.live_escrow_held)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Platform Fees Earned</span>
                <strong className="text-amber-300">
                  {money(data.balances?.live_platform_fees)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Seller Payouts Paid</span>
                <strong>{money(data.balances?.live_payouts_paid)}</strong>
              </div>
            </div>

            <div className="glass-card p-5 space-y-2">
              <h2 className="font-bold text-amber-300 text-xs uppercase tracking-wider">
                Sandbox (Test) Balances — Isolated
              </h2>
              <div className="flex justify-between">
                <span className="text-text-secondary">Sandbox Wallets</span>
                <strong>{money(data.balances?.sandbox_wallet_total)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Sandbox Escrow Held</span>
                <strong>{money(data.balances?.sandbox_escrow_held)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Sandbox Fees</span>
                <strong>{money(data.balances?.sandbox_platform_fees)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-text-secondary">Sandbox Payouts Paid</span>
                <strong>{money(data.balances?.sandbox_payouts_paid)}</strong>
              </div>
            </div>
          </div>

          <div className="glass-card p-5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            {[
              ["Open Fraud Alerts", data.counts?.open_fraud_alerts ?? 0],
              ["Active Chargebacks", data.counts?.open_chargebacks ?? 0],
              ["Failed Webhooks", data.counts?.failed_webhooks ?? 0],
              ["Completed Refunds", data.counts?.total_refunds ?? 0],
            ].map(([label, val]) => (
              <div key={label} className="p-3 rounded-xl bg-black/20">
                <strong className="block text-xl text-white">{val}</strong>
                <span className="text-xs text-text-secondary">{label}</span>
              </div>
            ))}
          </div>
        </div>
      ) : subView === "transactions" ? (
        <div className="space-y-4">
          <form onSubmit={handleAdminRefund} className="glass-card p-5 space-y-3">
            <h2 className="font-bold text-base">Issue Verified Admin Stripe Refund</h2>
            <input
              type="text"
              className="safety-input"
              placeholder="Held Card Order UUID"
              value={refundOrderId}
              onChange={(e) => setRefundOrderId(e.target.value)}
              required
            />
            <textarea
              rows={2}
              className="safety-input"
              placeholder="Audit explanation (min 10 characters)"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              minLength={10}
              required
            />
            <button
              type="submit"
              disabled={busyId === "admin-refund"}
              className="btn-gold text-xs disabled:opacity-50"
            >
              {busyId === "admin-refund" ? "Refunding..." : "Issue Stripe Refund"}
            </button>
          </form>

          <div className="glass-card p-5 space-y-2">
            <h3 className="font-bold text-base">Recent Stripe Sessions</h3>
            {(data.sessions || []).length === 0 ? (
              <p className="text-text-muted">No payment sessions recorded.</p>
            ) : (
              (data.sessions || []).map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap justify-between gap-2 p-3 rounded-xl bg-black/20 text-xs"
                >
                  <div>
                    <strong className="capitalize text-white">{s.kind}</strong>{" "}
                    <span className="text-amber-300">({s.payment_mode})</span> ·{" "}
                    <span>{money(s.amount_usd)}</span>
                    {s.three_d_secure_status && (
                      <span className="ml-2 text-emerald-300">
                        3DS: {s.three_d_secure_status}
                      </span>
                    )}
                    {s.risk_score != null && (
                      <span className="ml-2 text-text-secondary">
                        Risk: {s.risk_score} ({s.risk_level})
                      </span>
                    )}
                    <p className="text-text-muted font-mono mt-0.5">
                      {s.stripe_checkout_session_id || s.id}
                    </p>
                  </div>
                  <span className="capitalize px-2 py-1 rounded bg-white/10 h-fit">
                    {s.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : subView === "fraud" ? (
        <div className="space-y-3">
          {(data.alerts || []).length === 0 ? (
            <p className="glass-card p-6 text-center text-text-muted">No fraud alerts.</p>
          ) : (
            (data.alerts || []).map((a) => (
              <article key={a.id} className="glass-card p-5 space-y-3 text-xs">
                <div className="flex justify-between flex-wrap gap-2">
                  <strong className="text-amber-300 uppercase">
                    Risk {a.risk_score}/100 · {a.risk_level} ({a.payment_mode})
                  </strong>
                  <span className="capitalize">{a.status}</span>
                </div>
                <p className="text-text-secondary">
                  User {a.user_id} · Action: {a.action_taken}
                </p>
                <p className="font-mono text-rose-300">
                  Flags: {(a.flags || []).join(", ") || "none"}
                </p>
                {a.status === "open" && (
                  <div className="space-y-2 pt-2 border-t border-white/10">
                    <textarea
                      rows={2}
                      className="safety-input"
                      placeholder="Review note (min 10 characters)"
                      value={notes[a.id] || ""}
                      onChange={(e) => setNotes((n) => ({ ...n, [a.id]: e.target.value }))}
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => handleFraudDecision(a.id, "approved")}
                        className="btn-gold text-xs"
                      >
                        Approve & Lift Hold
                      </button>
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => handleFraudDecision(a.id, "confirmed_fraud")}
                        className="px-3 py-1.5 rounded-lg bg-red-500/20 text-red-300 font-semibold"
                      >
                        Confirm Fraud
                      </button>
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => handleFraudDecision(a.id, "dismissed")}
                        className="px-3 py-1.5 rounded-lg bg-white/10 text-white"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      ) : subView === "chargebacks" ? (
        <div className="space-y-3">
          {(data.chargebacks || []).length === 0 ? (
            <p className="glass-card p-6 text-center text-text-muted">No Stripe chargebacks.</p>
          ) : (
            (data.chargebacks || []).map((c) => (
              <article key={c.id} className="glass-card p-5 space-y-3 text-xs">
                <div className="flex justify-between flex-wrap gap-2">
                  <strong className="text-rose-300 font-mono">{c.stripe_dispute_id}</strong>
                  <span className="capitalize">
                    {c.status} · {money(c.amount_usd)} ({c.payment_mode})
                  </span>
                </div>
                <p className="text-text-secondary">
                  Reason: {c.reason} · Order: {c.order_id || "unmatched"}
                  {c.evidence_due_by
                    ? ` · Evidence due ${new Date(c.evidence_due_by).toLocaleString()}`
                    : ""}
                </p>
                {c.evidence_submitted ? (
                  <p className="text-emerald-300">Evidence submitted: {c.evidence_summary}</p>
                ) : (
                  <div className="space-y-2 pt-2 border-t border-white/10">
                    <textarea
                      rows={3}
                      className="safety-input"
                      placeholder="Summarize delivery proof, timestamps, and buyer confirmation evidence (20+ chars)"
                      value={notes[c.stripe_dispute_id] || ""}
                      onChange={(e) =>
                        setNotes((n) => ({ ...n, [c.stripe_dispute_id]: e.target.value }))
                      }
                    />
                    <button
                      type="button"
                      disabled={busyId === c.stripe_dispute_id}
                      onClick={() => handleSubmitEvidence(c.stripe_dispute_id)}
                      className="btn-gold text-xs"
                    >
                      Submit Evidence to Stripe
                    </button>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      ) : subView === "reconciliation" ? (
        <div className="space-y-4">
          <div className="glass-card p-5 space-y-2 text-xs">
            <h3 className="font-bold text-sm">Discrepancy Summary</h3>
            <p>Orphan paid order sessions: {(data.orphan_paid_orders || []).length}</p>
            <p>Orphan paid deposits: {(data.orphan_paid_deposits || []).length}</p>
            <p>Stuck pending sessions (&gt;15m): {(data.stuck_pending_sessions || []).length}</p>
            <p>Failed webhooks: {(data.failed_webhooks || []).length}</p>
          </div>
          {(data.stuck_pending_sessions || []).map((s) => (
            <div
              key={s.id}
              className="glass-card p-4 flex items-center justify-between gap-3 text-xs"
            >
              <div>
                <strong className="text-white font-mono">
                  {s.stripe_checkout_session_id}
                </strong>
                <p className="text-text-secondary">
                  {s.kind} · {money(s.amount_usd)} ({s.payment_mode})
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === s.stripe_checkout_session_id}
                onClick={() => handleReconcileSession(s.stripe_checkout_session_id)}
                className="btn-gold text-xs"
              >
                Reconcile with Stripe
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="glass-card p-5 space-y-2 text-xs">
          <h3 className="font-bold text-sm">Payment Email Outbox</h3>
          {(data.emails || []).length === 0 ? (
            <p className="text-text-muted">No payment emails logged yet.</p>
          ) : (
            (data.emails || []).map((m) => (
              <div
                key={m.id}
                className="flex justify-between gap-2 p-2.5 rounded-xl bg-black/20"
              >
                <div>
                  <strong className="text-white">{m.subject}</strong>
                  <p className="text-text-muted">
                    To {m.recipient_email} · {m.template} ({m.payment_mode})
                  </p>
                </div>
                <span className="capitalize px-2 py-0.5 rounded bg-white/10 h-fit">
                  {m.status}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
