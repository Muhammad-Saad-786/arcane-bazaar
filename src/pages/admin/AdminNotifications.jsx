import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Bell, Mail, Send, Settings } from "lucide-react";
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

export default function AdminNotifications() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("notifications", {}, reloadToken);
  const [tab, setTab] = useState("compose");
  const [composer, setComposer] = useState({
    audience: "all",
    targetUserId: "",
    title: "",
    message: "",
    notifType: "order",
    link: "/dashboard/notifications",
  });
  const [confirmSend, setConfirmSend] = useState(false);
  const [rulesDraft, setRulesDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const broadcasts = data?.broadcasts || [];
  const emailLog = data?.emailLog || [];
  const srv = data?.notificationSettings || {};

  const rules = rulesDraft ?? {
    order_placed_email: srv.order_placed_email !== false,
    deposit_verified_email: srv.deposit_verified_email !== false,
    refund_issued_email: srv.refund_issued_email !== false,
    payout_sent_email: srv.payout_sent_email !== false,
    chargeback_alert_email: srv.chargeback_alert_email !== false,
    push_enabled: Boolean(srv.push_enabled),
  };

  async function executeSend() {
    setBusy(true);
    try {
      const res = await adminPost("notifications", {
        action: "send_notification",
        ...composer,
      });
      toast.success(`Live notification delivered to ${res.recipientsCount} recipient(s).`);
      setConfirmSend(false);
      setComposer({ audience: "all", targetUserId: "", title: "", message: "", notifType: "order", link: "/dashboard/notifications" });
      reload();
    } catch (err) {
      toast.error(err?.message || "Broadcast failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveRules(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("notifications", {
        action: "update_notification_settings",
        settings: rules,
      });
      toast.success("Automated notification rules updated.");
      setRulesDraft(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  const totalDelivered = broadcasts.reduce((s, b) => s + Number(b.recipients_count || 0), 0);
  const failedEmails = emailLog.filter((e) => e.status === "failed").length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notification Management"
        subtitle="Send real-time individual, buyer, seller, or platform-wide notifications and monitor transactional email delivery."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Broadcasts Sent" value={broadcasts.length} icon={Bell} tone="info" />
        <StatCard label="Total Live Deliveries" value={totalDelivered.toLocaleString()} icon={Send} tone="success" />
        <StatCard label="Transactional Emails" value={emailLog.length} icon={Mail} />
        <StatCard label="Failed Emails" value={failedEmails} icon={Settings} tone={failedEmails ? "danger" : "success"} />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "compose", label: "Send Live Notification" },
          { key: "history", label: "Broadcast History", count: broadcasts.length },
          { key: "emails", label: "Email Delivery Log", count: emailLog.length },
          { key: "rules", label: "Automation Rules" },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "compose" ? (
        <SectionCard
          title="Instant Notification Broadcaster"
          subtitle="Delivered immediately via Supabase Realtime toast + notification bell across all active sessions."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setConfirmSend(true);
            }}
            className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl text-xs"
          >
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Audience</span>
              <select
                className="adm-select w-full"
                value={composer.audience}
                onChange={(e) => setComposer({ ...composer, audience: e.target.value })}
              >
                <option value="individual">Individual User</option>
                <option value="buyers">Buyers Only</option>
                <option value="sellers">Verified Sellers Only</option>
                <option value="all">Platform-Wide (All Active Users)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Notification Type</span>
              <select
                className="adm-select w-full"
                value={composer.notifType}
                onChange={(e) => setComposer({ ...composer, notifType: e.target.value })}
              >
                <option value="order">Marketplace / Order Update</option>
                <option value="security">Security / Important Alert</option>
              </select>
            </label>

            {composer.audience === "individual" && (
              <label className="space-y-1 md:col-span-2">
                <span style={{ color: "var(--adm-text-2)" }}>Target User UUID</span>
                <input
                  required
                  className="adm-input w-full font-mono"
                  placeholder="Paste user UUID from Buyers or Sellers directory"
                  value={composer.targetUserId}
                  onChange={(e) => setComposer({ ...composer, targetUserId: e.target.value })}
                />
              </label>
            )}

            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Title</span>
              <input
                required
                maxLength={200}
                className="adm-input w-full"
                placeholder="Announcement headline"
                value={composer.title}
                onChange={(e) => setComposer({ ...composer, title: e.target.value })}
              />
            </label>

            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Destination Link</span>
              <input
                className="adm-input w-full"
                placeholder="/marketplace or /dashboard/notifications"
                value={composer.link}
                onChange={(e) => setComposer({ ...composer, link: e.target.value })}
              />
            </label>

            <label className="space-y-1 md:col-span-2">
              <span style={{ color: "var(--adm-text-2)" }}>Message Body</span>
              <textarea
                required
                rows={4}
                maxLength={1000}
                className="adm-textarea w-full"
                placeholder="Write a concise, clear message..."
                value={composer.message}
                onChange={(e) => setComposer({ ...composer, message: e.target.value })}
              />
            </label>

            <div className="md:col-span-2 flex justify-end">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                <Send size={14} /> Dispatch Live Notification
              </button>
            </div>
          </form>
        </SectionCard>
      ) : tab === "history" ? (
        <DataTable
          tableId="notif-history"
          rows={broadcasts}
          searchPlaceholder="Search title, audience, message..."
          searchFields={["title", "audience", "message"]}
          columns={[
            { key: "created_at", label: "Sent At", render: (r) => fmtDate(r.created_at) },
            { key: "audience", label: "Audience", render: (r) => <StatusBadge value={r.audience} /> },
            { key: "title", label: "Title" },
            { key: "recipients_count", label: "Delivered", numeric: true },
            { key: "notif_type", label: "Type", render: (r) => <StatusBadge value={r.notif_type} /> },
          ]}
        />
      ) : tab === "emails" ? (
        <DataTable
          tableId="notif-emails"
          rows={emailLog}
          exportFilename="email-delivery-log.csv"
          searchPlaceholder="Search recipient, template, subject..."
          searchFields={["recipient_email", "template", "subject", "status"]}
          columns={[
            { key: "created_at", label: "Queued", render: (r) => fmtDate(r.created_at) },
            { key: "recipient_email", label: "Recipient" },
            { key: "template", label: "Template", render: (r) => <StatusBadge value={r.template} /> },
            { key: "subject", label: "Subject", render: (r) => <span className="truncate max-w-xs block">{r.subject}</span> },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
          ]}
        />
      ) : (
        <SectionCard title="Automated Transactional Notification Rules" subtitle="Control automated payment and security email triggers">
          <form onSubmit={saveRules} className="space-y-3 max-w-xl text-xs">
            {[
              ["order_placed_email", "Send email when an order payment is verified"],
              ["deposit_verified_email", "Send email when a wallet deposit is credited"],
              ["refund_issued_email", "Send email when a card or wallet refund is processed"],
              ["payout_sent_email", "Send email when a seller payout settles"],
              ["chargeback_alert_email", "Alert admins immediately on Stripe chargebacks"],
              ["push_enabled", "Enable web push channel (when VAPID keys configured)"],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center justify-between gap-3 py-2 cursor-pointer" style={{ borderBottom: "1px solid var(--adm-border)" }}>
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(rules[key])}
                  onChange={(e) => setRulesDraft({ ...rules, [key]: e.target.checked })}
                />
              </label>
            ))}
            <div className="flex justify-end pt-2">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                Save Automation Rules
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      <ConfirmDialog
        key={confirmSend ? "open" : "closed"}
        open={confirmSend}
        title={`Dispatch Notification to "${composer.audience}"?`}
        description={`"${composer.title}" will be delivered instantly to active user sessions matching the selected audience.`}
        confirmLabel="Send Now"
        requireReason={false}
        busy={busy}
        onCancel={() => setConfirmSend(false)}
        onConfirm={executeSend}
      />
    </div>
  );
}
