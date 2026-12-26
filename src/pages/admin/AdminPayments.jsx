import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { AlertTriangle, CreditCard, RefreshCw, ShieldAlert, Webhook } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  DataTable,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminPayments() {
  const { reloadToken } = useOutletContext();
  const [mode, setMode] = useState("");
  const [tab, setTab] = useState("sessions");
  const { loading, data, error, reload } = useAdminData("payments", { mode }, reloadToken);
  const [evidenceText, setEvidenceText] = useState({});
  const [busyId, setBusyId] = useState("");

  async function reconcile(sessionId) {
    setBusyId(sessionId);
    try {
      await adminPost("payments", { action: "reconcile_session", sessionId });
      toast.success("Reconciled with Stripe.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Reconciliation failed.");
    } finally {
      setBusyId("");
    }
  }

  async function submitEvidence(disputeId) {
    const text = (evidenceText[disputeId] || "").trim();
    if (text.length < 20) return toast.error("Provide at least 20 characters of evidence.");
    setBusyId(disputeId);
    try {
      await adminPost("payments", { action: "submit_chargeback_evidence", disputeId, evidenceText: text });
      toast.success("Dispute evidence submitted to Stripe.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Submission failed.");
    } finally {
      setBusyId("");
    }
  }

  const ov = data?.overview || {};
  const sessions = data?.sessions || [];
  const refunds = data?.refunds || [];
  const chargebacks = data?.chargebacks || [];
  const webhooks = data?.webhooks || [];
  const recon = data?.reconciliation || {};

  return (
    <div className="space-y-5">
      <PageHeader
        title="Payments & Stripe Operations"
        subtitle="Monitor Stripe Checkout sessions, 3DS verification, webhook health, reconciliation, refunds, and chargebacks."
        actions={
          <select className="adm-select" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">All Environments</option>
            <option value="live">Production (Live)</option>
            <option value="sandbox">Sandbox (Test)</option>
          </select>
        }
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <StatCard
              label="Active Server Mode"
              value={(data?.activeMode || "sandbox").toUpperCase()}
              sub={data?.cardEnabled ? "Stripe API connected" : "Stripe unconfigured"}
              icon={CreditCard}
              tone={data?.activeMode === "live" ? "success" : "warning"}
            />
            <StatCard
              label="Est. Processing Fees"
              value={fmtUsd(data?.processingFeesUsd)}
              sub={`${sessions.filter((s) => s.status === "succeeded").length} verified card payments`}
              tone="info"
            />
            <StatCard
              label="Chargebacks / Duplicates"
              value={`${ov.counts?.open_chargebacks || 0} / ${data?.duplicateCandidates?.length || 0}`}
              sub={`${refunds.length} refunds logged`}
              icon={ShieldAlert}
              tone={ov.counts?.open_chargebacks ? "danger" : "neutral"}
            />
            <StatCard
              label="Failed Webhooks"
              value={ov.counts?.failed_webhooks || 0}
              sub={`${(recon.stuck_pending_sessions || []).length} stuck pending sessions`}
              icon={Webhook}
              tone={ov.counts?.failed_webhooks ? "danger" : "success"}
            />
          </div>

          <AdminTabs
            active={tab}
            onChange={setTab}
            tabs={[
              { key: "sessions", label: "Stripe Sessions", count: sessions.length },
              { key: "refunds", label: "Refunds", count: refunds.length },
              { key: "chargebacks", label: "Chargebacks", count: chargebacks.length },
              { key: "webhooks", label: "Webhooks", count: webhooks.length },
              {
                key: "reconciliation",
                label: "Reconciliation",
                count:
                  (recon.orphan_paid_orders?.length || 0) +
                  (recon.orphan_paid_deposits?.length || 0) +
                  (recon.stuck_pending_sessions?.length || 0),
              },
            ]}
          />

          {tab === "sessions" && (
            <DataTable
              tableId="payments-sessions"
              rows={sessions}
              exportFilename="stripe-sessions.csv"
              searchPlaceholder="Search session ID, PaymentIntent, user..."
              searchFields={["stripe_checkout_session_id", "stripe_payment_intent_id", "user_id", "kind"]}
              columns={[
                { key: "kind", label: "Type", render: (r) => <StatusBadge value={r.kind} /> },
                { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
                { key: "amount_usd", label: "Amount", numeric: true, render: (r) => fmtUsd(r.amount_usd) },
                { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
                { key: "three_d_secure_status", label: "3DS", render: (r) => r.three_d_secure_status ? <StatusBadge value={r.three_d_secure_status} /> : "—" },
                { key: "risk_score", label: "Risk", numeric: true, render: (r) => r.risk_score ?? "—" },
                { key: "stripe_checkout_session_id", label: "Stripe Session", render: (r) => <span className="font-mono text-[11px]">{r.stripe_checkout_session_id?.slice(0, 22) || "—"}</span> },
                { key: "created_at", label: "Created", render: (r) => fmtDate(r.created_at) },
              ]}
            />
          )}

          {tab === "refunds" && (
            <DataTable
              tableId="payments-refunds"
              rows={refunds}
              exportFilename="stripe-refunds.csv"
              columns={[
                { key: "order_id", label: "Order", render: (r) => <span className="font-mono">#{String(r.order_id).slice(0, 8)}</span> },
                { key: "kind", label: "Kind", render: (r) => <StatusBadge value={r.kind} /> },
                { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
                { key: "amount_usd", label: "Amount", numeric: true, render: (r) => fmtUsd(r.amount_usd) },
                { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
                { key: "stripe_refund_id", label: "Refund ID", render: (r) => <span className="font-mono text-xs">{r.stripe_refund_id || "—"}</span> },
                { key: "reason", label: "Reason" },
              ]}
            />
          )}

          {tab === "chargebacks" && (
            <div className="space-y-3">
              {chargebacks.length === 0 ? (
                <SectionCard><p className="text-xs text-center py-6" style={{ color: "var(--adm-text-3)" }}>No Stripe chargebacks recorded.</p></SectionCard>
              ) : (
                chargebacks.map((c) => (
                  <SectionCard
                    key={c.id}
                    title={`${c.stripe_dispute_id} · ${fmtUsd(c.amount_usd)}`}
                    subtitle={`Reason: ${c.reason} · Mode: ${c.payment_mode} · Order: ${c.order_id || "Unmatched"}`}
                    actions={<StatusBadge value={c.status} />}
                  >
                    {c.evidence_submitted ? (
                      <p className="text-xs" style={{ color: "var(--adm-success)" }}>
                        Evidence submitted: {c.evidence_summary}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        <textarea
                          rows={2}
                          className="adm-textarea w-full"
                          placeholder="Provide delivery proof timestamps, chat transcripts, and buyer receipt summary (20+ chars)..."
                          value={evidenceText[c.stripe_dispute_id] || ""}
                          onChange={(e) => setEvidenceText((m) => ({ ...m, [c.stripe_dispute_id]: e.target.value }))}
                        />
                        <button
                          type="button"
                          className="adm-btn adm-btn-primary text-xs"
                          disabled={busyId === c.stripe_dispute_id}
                          onClick={() => submitEvidence(c.stripe_dispute_id)}
                        >
                          Submit Evidence to Stripe
                        </button>
                      </div>
                    )}
                  </SectionCard>
                ))
              )}
            </div>
          )}

          {tab === "webhooks" && (
            <DataTable
              tableId="payments-webhooks"
              rows={webhooks}
              columns={[
                { key: "stripe_event_id", label: "Event ID", render: (r) => <span className="font-mono text-xs">{r.stripe_event_id}</span> },
                { key: "event_type", label: "Type" },
                { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
                { key: "status", label: "Delivery", render: (r) => <StatusBadge value={r.status} /> },
                { key: "error", label: "Error", render: (r) => r.error || "—" },
                { key: "received_at", label: "Received", render: (r) => fmtDate(r.received_at) },
              ]}
            />
          )}

          {tab === "reconciliation" && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <SectionCard title="Production (Live) Ledger Summary">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between"><span>User Wallets</span><strong className="tabular-nums">{fmtUsd(ov.balances?.live_wallet_total)}</strong></div>
                    <div className="flex justify-between"><span>Held Escrow</span><strong className="tabular-nums">{fmtUsd(ov.balances?.live_escrow_held)}</strong></div>
                    <div className="flex justify-between"><span>Platform Fees</span><strong className="tabular-nums">{fmtUsd(ov.balances?.live_platform_fees)}</strong></div>
                    <div className="flex justify-between"><span>Seller Payouts Paid</span><strong className="tabular-nums">{fmtUsd(ov.balances?.live_payouts_paid)}</strong></div>
                  </div>
                </SectionCard>
                <SectionCard title="Sandbox (Test) Isolated Summary">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between"><span>Sandbox Wallets</span><strong className="tabular-nums">{fmtUsd(ov.balances?.sandbox_wallet_total)}</strong></div>
                    <div className="flex justify-between"><span>Sandbox Escrow</span><strong className="tabular-nums">{fmtUsd(ov.balances?.sandbox_escrow_held)}</strong></div>
                    <div className="flex justify-between"><span>Sandbox Fees</span><strong className="tabular-nums">{fmtUsd(ov.balances?.sandbox_platform_fees)}</strong></div>
                    <div className="flex justify-between"><span>Sandbox Payouts</span><strong className="tabular-nums">{fmtUsd(ov.balances?.sandbox_payouts_paid)}</strong></div>
                  </div>
                </SectionCard>
              </div>
              <SectionCard title="Stuck Pending Sessions (>15m)" actions={<AlertTriangle size={14} />}>
                {(recon.stuck_pending_sessions || []).length === 0 ? (
                  <p className="text-xs" style={{ color: "var(--adm-success)" }}>All verified sessions reconciled cleanly.</p>
                ) : (
                  <div className="space-y-2">
                    {recon.stuck_pending_sessions.map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-3 p-2.5 rounded-lg text-xs" style={{ background: "var(--adm-elevated)" }}>
                        <span className="font-mono">{s.stripe_checkout_session_id} · {fmtUsd(s.amount_usd)}</span>
                        <button
                          type="button"
                          className="adm-btn adm-btn-primary text-xs"
                          disabled={busyId === s.stripe_checkout_session_id}
                          onClick={() => reconcile(s.stripe_checkout_session_id)}
                        >
                          <RefreshCw size={12} /> Sync Stripe
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </div>
          )}
        </>
      )}
    </div>
  );
}
