import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Activity, Database, Flag, Mail, Send, Webhook } from "lucide-react";
import { adminPost, fmtDate, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminSystemAudit() {
  const { actor, reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("system", {}, reloadToken);
  const [tab, setTab] = useState("audit");
  const [selectedLog, setSelectedLog] = useState(null);
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendTestEmail(channel) {
    setBusy(true);
    try {
      const res = await adminPost("system", {
        action: "send_test_email",
        channel,
        recipientEmail: testEmailTo.trim() || actor?.email,
      });
      toast.success(
        res.result?.status === "sent"
          ? `Test email sent via ${channel} mailbox!`
          : `Queued in email outbox (${res.result?.status || "queued"}). Add Zoho SMTP password in .env to deliver live.`,
      );
      reload();
    } catch (err) {
      toast.error(err?.message || "Email test failed.");
    } finally {
      setBusy(false);
    }
  }

  const auditLogs = data?.auditLogs || [];
  const health = data?.health || {};
  const webhooks = data?.webhooks || [];
  const srv = data?.systemSettings || { maintenance_mode: false, feature_flags: {} };

  const sys = settingsDraft ?? {
    maintenance_mode: Boolean(srv.maintenance_mode),
    feature_flags: {
      card_checkout: srv.feature_flags?.card_checkout !== false,
      wallet_deposits: srv.feature_flags?.wallet_deposits !== false,
      stripe_connect: srv.feature_flags?.stripe_connect !== false,
      fraud_engine: srv.feature_flags?.fraud_engine !== false,
      ai_support_drafts: srv.feature_flags?.ai_support_drafts !== false,
      coupons: srv.feature_flags?.coupons !== false,
    },
  };

  async function saveSystemSettings(reason) {
    setBusy(true);
    try {
      await adminPost("system", {
        action: "update_system_settings",
        settings: sys,
        reason,
      });
      toast.success("System controls & feature flags updated.");
      setSettingsDraft(null);
      setConfirmSave(false);
      reload();
    } catch (err) {
      toast.error(err?.message || "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="System Health & Immutable Audit Logs"
        subtitle="Before-and-after administrative change history, financial action ledger, integration health, maintenance mode, and feature flags."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Database & API" value={health.database || "checking"} sub={fmtDate(health.serverTime)} icon={Database} tone="success" />
        <StatCard
          label="Stripe Integration"
          value={health.stripeConfigured ? String(health.stripeMode).toUpperCase() : "Not configured"}
          sub={health.webhookSecretConfigured ? "Webhook signing active" : "Webhook secret missing"}
          icon={Activity}
          tone={health.stripeConfigured && health.webhookSecretConfigured ? "success" : "warning"}
        />
        <StatCard label="Failed Webhooks" value={health.failedWebhooks || 0} icon={Webhook} tone={health.failedWebhooks ? "danger" : "success"} />
        <StatCard
          label="Email (Zoho Mail)"
          value={
            health.zohoPaymentsConfigured || health.zohoSupportConfigured
              ? "Zoho SMTP"
              : health.resendConfigured
                ? "Resend"
                : "Outbox Only"
          }
          sub={`Pay: ${health.zohoPaymentsConfigured ? "Ready" : "Not set"} · Sup: ${health.zohoSupportConfigured ? "Ready" : "Not set"} · ${health.failedEmails || 0} failed`}
          icon={Mail}
          tone={
            health.zohoPaymentsConfigured || health.zohoSupportConfigured
              ? "success"
              : health.failedEmails
                ? "danger"
                : "warning"
          }
        />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "audit", label: "Audit Log", count: auditLogs.length },
          { key: "financial", label: "Financial Audit Trail", count: auditLogs.filter((l) => l.is_financial).length },
          { key: "webhooks", label: "Stripe Webhooks", count: webhooks.length },
          { key: "controls", label: "Maintenance & Feature Flags" },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "audit" || tab === "financial" ? (
        <DataTable
          tableId={`system-${tab}`}
          rows={tab === "financial" ? auditLogs.filter((l) => l.is_financial) : auditLogs}
          exportFilename={`admin-${tab}-logs.csv`}
          searchPlaceholder="Search staff, module, action, target, reason..."
          searchFields={["actor_username", "actor_role", "module", "action", "target_type", "target_id", "reason"]}
          onRowClick={setSelectedLog}
          columns={[
            { key: "created_at", label: "Timestamp", render: (r) => fmtDate(r.created_at) },
            { key: "actor_username", label: "Staff", render: (r) => `${r.actor_username} (${r.actor_role})` },
            { key: "module", label: "Module", render: (r) => <StatusBadge value={r.module} /> },
            { key: "action", label: "Action", render: (r) => <span className="font-mono text-xs">{r.action}</span> },
            { key: "target_id", label: "Target", render: (r) => <span className="font-mono text-xs">{r.target_type}:{String(r.target_id || "—").slice(0, 12)}</span> },
            { key: "is_financial", label: "Scope", render: (r) => <StatusBadge value={r.is_financial ? "financial" : "ops"} tone={r.is_financial ? "warning" : "neutral"} /> },
            { key: "reason", label: "Reason", render: (r) => <span className="truncate max-w-[180px] block">{r.reason || "—"}</span> },
          ]}
        />
      ) : tab === "webhooks" ? (
        <DataTable
          tableId="system-webhooks"
          rows={webhooks}
          searchPlaceholder="Search event ID, type, status..."
          searchFields={["stripe_event_id", "event_type", "status", "error"]}
          columns={[
            { key: "received_at", label: "Received", render: (r) => fmtDate(r.received_at || r.created_at) },
            { key: "event_type", label: "Event Type", render: (r) => <span className="font-mono text-xs">{r.event_type}</span> },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
            { key: "error", label: "Error", render: (r) => <span className="text-xs truncate max-w-xs block">{r.error || "—"}</span> },
          ]}
        />
      ) : (
        <div className="space-y-4 max-w-2xl">
          <SectionCard
            title="Zoho Mail SMTP Diagnostics"
            subtitle={`Host: ${health.zohoHost || "smtp.zoho.com"} · Payments: ${health.paymentsFrom || "payments@zazastore.games"} · Support: ${health.supportFrom || "support@zaza.games"}`}
          >
            <div className="flex flex-wrap gap-2 items-center text-xs">
              <input
                type="email"
                className="adm-input flex-1 min-w-[200px]"
                placeholder={actor?.email || "Recipient email"}
                value={testEmailTo}
                onChange={(e) => setTestEmailTo(e.target.value)}
              />
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => sendTestEmail("payments")}
              >
                <Send size={13} /> Test payments@
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => sendTestEmail("support")}
              >
                <Send size={13} /> Test support@
              </button>
            </div>
          </SectionCard>

          <SectionCard
            title="Maintenance Mode & Feature Flags"
            subtitle="Toggle platform capabilities safely with mandatory audit logging."
            actions={<Flag size={15} style={{ color: "var(--adm-text-3)" }} />}
          >
            <div className="space-y-4 text-xs">
            <label
              className="flex items-center justify-between gap-4 p-3 rounded-lg cursor-pointer"
              style={{
                background: sys.maintenance_mode ? "var(--adm-danger-soft)" : "var(--adm-elevated)",
                border: `1px solid ${sys.maintenance_mode ? "var(--adm-danger)" : "var(--adm-border)"}`,
              }}
            >
              <div>
                <p className="font-semibold">Global Maintenance Mode</p>
                <p style={{ color: "var(--adm-text-2)" }}>Displays maintenance state for marketplace checkout and announcements.</p>
              </div>
              <input
                type="checkbox"
                checked={sys.maintenance_mode}
                onChange={(e) => setSettingsDraft({ ...sys, maintenance_mode: e.target.checked })}
              />
            </label>

            <div className="space-y-2">
              <p className="font-semibold uppercase tracking-wider text-[11px]" style={{ color: "var(--adm-text-3)" }}>
                Feature Flags
              </p>
              {[
                ["card_checkout", "Direct Stripe Card Checkout (3DS)"],
                ["wallet_deposits", "Stripe Wallet Deposits"],
                ["stripe_connect", "Stripe Connect Seller Payouts"],
                ["fraud_engine", "Real-Time Fraud Risk Scoring"],
                ["ai_support_drafts", "AI-Assisted Support Reply Drafts"],
                ["coupons", "Promotional Coupons & Campaigns"],
              ].map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-3 py-2 cursor-pointer"
                  style={{ borderBottom: "1px solid var(--adm-border)" }}
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(sys.feature_flags[key])}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...sys,
                        feature_flags: { ...sys.feature_flags, [key]: e.target.checked },
                      })
                    }
                  />
                </label>
              ))}
            </div>

            <div className="flex justify-end">
              <button type="button" className="adm-btn adm-btn-primary" disabled={busy} onClick={() => setConfirmSave(true)}>
                Apply System Controls
              </button>
            </div>
          </div>
          </SectionCard>
        </div>
      )}

      <DetailDrawer
        open={Boolean(selectedLog)}
        title={selectedLog ? `Audit Entry · ${selectedLog.action}` : "Audit Entry"}
        subtitle={selectedLog ? `${selectedLog.actor_username} (${selectedLog.actor_role}) · ${fmtDate(selectedLog.created_at)}` : ""}
        onClose={() => setSelectedLog(null)}
      >
        {selectedLog && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2.5 p-3 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
              <div><span style={{ color: "var(--adm-text-3)" }}>Module:</span> {selectedLog.module}</div>
              <div><span style={{ color: "var(--adm-text-3)" }}>Target:</span> {selectedLog.target_type}:{selectedLog.target_id || "—"}</div>
              <div><span style={{ color: "var(--adm-text-3)" }}>Financial:</span> {selectedLog.is_financial ? "Yes" : "No"}</div>
              <div><span style={{ color: "var(--adm-text-3)" }}>IP Hash:</span> <span className="font-mono">{selectedLog.ip_hash?.slice(0, 14) || "—"}</span></div>
            </div>
            {selectedLog.reason && (
              <div>
                <p className="font-semibold mb-1">Audit Reason</p>
                <p className="p-2.5 rounded-lg" style={{ background: "var(--adm-elevated)" }}>{selectedLog.reason}</p>
              </div>
            )}
            <div>
              <p className="font-semibold mb-1">Before State</p>
              <pre className="p-3 rounded-lg overflow-x-auto text-[11px] font-mono" style={{ background: "var(--adm-elevated)" }}>
                {selectedLog.before_data ? JSON.stringify(selectedLog.before_data, null, 2) : "null"}
              </pre>
            </div>
            <div>
              <p className="font-semibold mb-1">After State</p>
              <pre className="p-3 rounded-lg overflow-x-auto text-[11px] font-mono" style={{ background: "var(--adm-elevated)" }}>
                {selectedLog.after_data ? JSON.stringify(selectedLog.after_data, null, 2) : "null"}
              </pre>
            </div>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        key={confirmSave ? "open" : "closed"}
        open={confirmSave}
        title="Confirm System Configuration Change"
        description="System toggles take effect immediately and are recorded in the immutable audit log."
        danger={sys.maintenance_mode}
        requireReason
        minReasonLength={10}
        busy={busy}
        onCancel={() => setConfirmSave(false)}
        onConfirm={saveSystemSettings}
      />
    </div>
  );
}
