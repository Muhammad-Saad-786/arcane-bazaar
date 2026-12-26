import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { AlertTriangle, Fingerprint, MessageSquareWarning, ShieldAlert, Sliders } from "lucide-react";
import { adminPost, fmtDate, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  ConfirmDialog,
  DataTable,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminTrustSafety() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("trust", {}, reloadToken);
  const [tab, setTab] = useState("alerts");
  const [reviewTarget, setReviewTarget] = useState(null);
  const [rulesDraft, setRulesDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const fraudAlerts = data?.fraudAlerts || [];
  const reports = data?.reports || [];
  const restrictions = data?.restrictions || [];
  const clusters = data?.multiAccountClusters || [];
  const offPlatform = data?.offPlatformSignals || [];
  const openAlerts = fraudAlerts.filter((a) => a.status === "open").length;

  const rules = rulesDraft ?? {
    block_score_threshold: data?.fraudRules?.block_score_threshold ?? 80,
    force_3ds_threshold: data?.fraudRules?.force_3ds_threshold ?? 45,
    max_failed_24h: data?.fraudRules?.max_failed_24h ?? 5,
    new_account_high_value_usd: data?.fraudRules?.new_account_high_value_usd ?? 500,
    off_platform_keywords: (data?.fraudRules?.off_platform_keywords || []).join(", "),
  };

  async function submitAlertDecision(note) {
    if (!reviewTarget) return;
    setBusy(true);
    try {
      await adminPost("trust", {
        action: "review_fraud_alert",
        alertId: reviewTarget.alert.id,
        decision: reviewTarget.decision,
        note,
      });
      toast.success(`Fraud alert marked as ${reviewTarget.decision.replaceAll("_", " ")}.`);
      setReviewTarget(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to review fraud alert.");
    } finally {
      setBusy(false);
    }
  }

  async function saveRules(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const keywords = String(rules.off_platform_keywords || "")
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      await adminPost("trust", {
        action: "update_fraud_rules",
        rules: {
          block_score_threshold: Number(rules.block_score_threshold),
          force_3ds_threshold: Number(rules.force_3ds_threshold),
          max_failed_24h: Number(rules.max_failed_24h),
          new_account_high_value_usd: Number(rules.new_account_high_value_usd),
          off_platform_keywords: keywords,
        },
      });
      toast.success("Automated fraud rules saved.");
      setRulesDraft(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Could not save rules.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Trust, Safety & Fraud Prevention"
        subtitle="Fraud alert investigation queue, multi-account IP correlation, off-platform solicitation detection, reports, and automated risk thresholds."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Open Fraud Alerts" value={openAlerts} icon={ShieldAlert} tone={openAlerts ? "danger" : "success"} />
        <StatCard label="IP Multi-Account Clusters" value={clusters.length} icon={Fingerprint} tone={clusters.length ? "warning" : "neutral"} />
        <StatCard label="Off-Platform Signals" value={offPlatform.length} icon={MessageSquareWarning} tone={offPlatform.length ? "warning" : "neutral"} />
        <StatCard label="Safety Reports" value={reports.length} sub={`${restrictions.length} restrictions`} icon={AlertTriangle} tone="info" />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "alerts", label: "Fraud Queue", count: openAlerts },
          { key: "clusters", label: "IP Correlation", count: clusters.length },
          { key: "chat", label: "Off-Platform Signals", count: offPlatform.length },
          { key: "reports", label: "Reports & Restrictions", count: reports.length },
          { key: "rules", label: "Risk Rules" },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "alerts" ? (
        <DataTable
          tableId="trust-fraud-alerts"
          rows={fraudAlerts}
          exportFilename="fraud-alerts.csv"
          searchPlaceholder="Search alert ID, user ID, order ID, flags..."
          searchFields={["id", "user_id", "order_id", "action_taken", (r) => (r.flags || []).join(" ")]}
          filters={[
            {
              key: "status",
              label: "Status",
              options: [
                { value: "open", label: "Open" },
                { value: "approved", label: "Approved" },
                { value: "confirmed_fraud", label: "Confirmed Fraud" },
                { value: "dismissed", label: "Dismissed" },
              ],
            },
            {
              key: "risk_level",
              label: "Risk",
              options: [
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ],
            },
          ]}
          columns={[
            { key: "created_at", label: "Detected", render: (r) => fmtDate(r.created_at) },
            { key: "risk_score", label: "Score", numeric: true, render: (r) => <StatusBadge value={`${r.risk_score} (${r.risk_level})`} tone={r.risk_score >= 70 ? "danger" : r.risk_score >= 40 ? "warning" : "info"} /> },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
            { key: "flags", label: "Signals", render: (r) => <span className="text-xs font-mono">{(r.flags || []).join(", ") || "—"}</span> },
            { key: "action_taken", label: "Action", render: (r) => <StatusBadge value={r.action_taken} /> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
            {
              key: "review",
              label: "Decision",
              sortable: false,
              render: (r) =>
                r.status === "open" ? (
                  <div className="flex gap-1.5">
                    <button type="button" className="adm-btn text-xs py-1 px-2" onClick={() => setReviewTarget({ alert: r, decision: "approved" })}>
                      Approve
                    </button>
                    <button type="button" className="adm-btn adm-btn-danger text-xs py-1 px-2" onClick={() => setReviewTarget({ alert: r, decision: "confirmed_fraud" })}>
                      Confirm Fraud
                    </button>
                    <button type="button" className="adm-btn text-xs py-1 px-2" onClick={() => setReviewTarget({ alert: r, decision: "dismissed" })}>
                      Dismiss
                    </button>
                  </div>
                ) : (
                  <span className="text-xs truncate max-w-[180px] block" style={{ color: "var(--adm-text-3)" }}>
                    {r.review_note || "Reviewed"}
                  </span>
                ),
            },
          ]}
        />
      ) : tab === "clusters" ? (
        <DataTable
          tableId="trust-clusters"
          rows={clusters.map((c) => ({ ...c, id: c.ip_hash }))}
          searchPlaceholder="Search IP hash or username..."
          searchFields={["ip_hash", (r) => r.users.map((u) => u.username).join(" ")]}
          emptyMessage="No shared-IP multi-account clusters detected in recent payment sessions."
          columns={[
            { key: "ip_hash", label: "Hashed IP Fingerprint", render: (r) => <span className="font-mono text-xs">{r.ip_hash.slice(0, 20)}…</span> },
            { key: "account_count", label: "Linked Accounts", numeric: true, render: (r) => <StatusBadge value={`${r.account_count} accounts`} tone={r.account_count >= 3 ? "danger" : "warning"} /> },
            {
              key: "users",
              label: "Usernames",
              sortable: false,
              render: (r) => (
                <div className="flex flex-wrap gap-1">
                  {r.users.map((u) => (
                    <span key={u.id} className="px-2 py-0.5 rounded text-[11px]" style={{ background: "var(--adm-elevated)" }}>
                      {u.username}
                    </span>
                  ))}
                </div>
              ),
            },
          ]}
        />
      ) : tab === "chat" ? (
        <DataTable
          tableId="trust-chat-signals"
          rows={offPlatform}
          searchPlaceholder="Search sender or message text..."
          searchFields={["sender_username", "content", "order_id"]}
          emptyMessage="No off-platform solicitation keywords detected in recent trade messages."
          columns={[
            { key: "created_at", label: "Sent", render: (r) => fmtDate(r.created_at) },
            { key: "sender_username", label: "Sender" },
            { key: "order_id", label: "Order", render: (r) => (r.order_id ? <span className="font-mono">#{String(r.order_id).slice(0, 8)}</span> : "Direct") },
            { key: "content", label: "Flagged Excerpt", render: (r) => <span className="text-xs break-words max-w-md block">{r.content}</span> },
          ]}
        />
      ) : tab === "reports" ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <SectionCard title="Safety Reports" subtitle="User-submitted listing and behavior reports">
            <DataTable
              tableId="trust-reports"
              rows={reports}
              pageSize={10}
              searchPlaceholder="Search reports..."
              columns={[
                { key: "created_at", label: "Date", render: (r) => fmtDate(r.created_at) },
                { key: "category", label: "Category", render: (r) => <StatusBadge value={r.category || r.reason || "report"} /> },
                { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status || "open"} /> },
                { key: "details", label: "Summary", render: (r) => <span className="truncate max-w-[200px] block">{r.details || r.description || "—"}</span> },
              ]}
            />
          </SectionCard>
          <SectionCard title="Account Restrictions & Appeals" subtitle="Active suspensions and pending appeal submissions">
            <DataTable
              tableId="trust-restrictions"
              rows={restrictions}
              pageSize={10}
              searchPlaceholder="Search restrictions..."
              columns={[
                { key: "created_at", label: "Issued", render: (r) => fmtDate(r.created_at) },
                { key: "kind", label: "Restriction", render: (r) => <StatusBadge value={r.kind || r.restriction_type || "restricted"} tone="danger" /> },
                { key: "submitted", label: "Appeal", render: (r) => <StatusBadge value={r.submitted ? (r.decided ? "decided" : "pending") : "none"} /> },
                { key: "reason", label: "Reason", render: (r) => <span className="truncate max-w-[200px] block">{r.reason || "—"}</span> },
              ]}
            />
          </SectionCard>
        </div>
      ) : (
        <SectionCard
          title="Automated Fraud Scoring Rules"
          subtitle="Server-enforced Stripe payment risk thresholds and off-platform chat monitors."
          actions={<Sliders size={15} style={{ color: "var(--adm-text-3)" }} />}
        >
          <form onSubmit={saveRules} className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl text-xs">
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Auto-Block Risk Score Threshold (0–100)</span>
              <input
                type="number"
                min="20"
                max="100"
                className="adm-input w-full"
                value={rules.block_score_threshold}
                onChange={(e) => setRulesDraft({ ...rules, block_score_threshold: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Force 3D Secure Threshold (0–100)</span>
              <input
                type="number"
                min="10"
                max="95"
                className="adm-input w-full"
                value={rules.force_3ds_threshold}
                onChange={(e) => setRulesDraft({ ...rules, force_3ds_threshold: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Max Failed Payments in 24h Before Hold</span>
              <input
                type="number"
                min="1"
                max="30"
                className="adm-input w-full"
                value={rules.max_failed_24h}
                onChange={(e) => setRulesDraft({ ...rules, max_failed_24h: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>New Account High-Value Review Threshold (USD)</span>
              <input
                type="number"
                min="25"
                max="10000"
                className="adm-input w-full"
                value={rules.new_account_high_value_usd}
                onChange={(e) => setRulesDraft({ ...rules, new_account_high_value_usd: e.target.value })}
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span style={{ color: "var(--adm-text-2)" }}>Off-Platform Solicitation Keywords (comma-separated)</span>
              <input
                type="text"
                className="adm-input w-full"
                value={rules.off_platform_keywords}
                onChange={(e) => setRulesDraft({ ...rules, off_platform_keywords: e.target.value })}
              />
            </label>
            <div className="md:col-span-2 flex justify-end">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                {busy ? "Saving..." : "Save Risk Rules"}
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      <ConfirmDialog
        key={reviewTarget ? `${reviewTarget.alert.id}:${reviewTarget.decision}` : "closed"}
        open={Boolean(reviewTarget)}
        title={
          reviewTarget
            ? `Mark Fraud Alert as ${reviewTarget.decision.replaceAll("_", " ")}`
            : "Review Fraud Alert"
        }
        description="Approving or dismissing releases any active fraud_review escrow hold on the linked order. Confirming fraud keeps escrow frozen for investigation."
        danger={reviewTarget?.decision === "confirmed_fraud"}
        requireReason
        minReasonLength={10}
        busy={busy}
        onCancel={() => setReviewTarget(null)}
        onConfirm={submitAlertDecision}
      />
    </div>
  );
}
