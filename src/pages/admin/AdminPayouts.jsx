import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Banknote, CheckCircle2, Clock, Link2 } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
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

export default function AdminPayouts() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("payouts", {}, reloadToken);
  const [tab, setTab] = useState("manual");
  const [confirmState, setConfirmState] = useState(null);
  const [rulesDraft, setRulesDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const wRules = rulesDraft ?? {
    min_withdrawal_usd: data?.withdrawalSettings?.min_withdrawal_usd ?? 10,
    max_daily_withdrawal_usd: data?.withdrawalSettings?.max_daily_withdrawal_usd ?? 5000,
    reserve_days_new_seller: data?.withdrawalSettings?.reserve_days_new_seller ?? 3,
    scheduled_payouts_enabled: Boolean(data?.withdrawalSettings?.scheduled_payouts_enabled),
    schedule_day: data?.withdrawalSettings?.schedule_day || "friday",
  };

  async function saveWithdrawalRules(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("payouts", {
        action: "update_withdrawal_settings",
        settings: {
          min_withdrawal_usd: Number(wRules.min_withdrawal_usd),
          max_daily_withdrawal_usd: Number(wRules.max_daily_withdrawal_usd),
          reserve_days_new_seller: Number(wRules.reserve_days_new_seller),
          scheduled_payouts_enabled: Boolean(wRules.scheduled_payouts_enabled),
          schedule_day: wRules.schedule_day,
        },
      });
      toast.success("Withdrawal limits & reserve rules updated.");
      setRulesDraft(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to save withdrawal settings.");
    } finally {
      setBusy(false);
    }
  }

  const manual = data?.manualWithdrawals || [];
  const connectPayouts = data?.connectPayouts || [];
  const accounts = data?.connectAccounts || [];
  const pendingManual = manual.filter((m) => m.status === "pending");

  async function decideManual(reason) {
    if (!confirmState) return;
    setBusy(true);
    try {
      await adminPost("payouts", {
        action: confirmState.action,
        transactionId: confirmState.id,
        reason,
      });
      toast.success("Withdrawal decision saved.");
      setConfirmState(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Withdrawal update failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Withdrawals & Payouts"
        subtitle="Approve or reject manual seller withdrawals, track Stripe Connect transfers, and manage payout reserves."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Pending Manual Queue" value={pendingManual.length} icon={Clock} tone={pendingManual.length ? "warning" : "neutral"} />
        <StatCard label="Stripe Connect Payouts" value={connectPayouts.length} icon={Banknote} tone="info" />
        <StatCard label="Onboarded Connect Accounts" value={accounts.filter((a) => a.payouts_enabled).length} icon={Link2} tone="success" />
        <StatCard label="Min Withdrawal" value={fmtUsd(data?.withdrawalSettings?.min_withdrawal_usd ?? 10)} sub={`Reserve ${data?.withdrawalSettings?.reserve_days_new_seller ?? 3}d new sellers`} icon={CheckCircle2} />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "manual", label: "Manual Requests", count: manual.length },
          { key: "connect", label: "Stripe Connect Transfers", count: connectPayouts.length },
          { key: "accounts", label: "Connected Accounts", count: accounts.length },
          { key: "settings", label: "Limits & Reserve Rules" },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "manual" ? (
        <DataTable
          tableId="payouts-manual"
          rows={manual}
          exportFilename="manual-withdrawals.csv"
          searchPlaceholder="Search seller or description..."
          searchFields={["seller_username", "description", "status"]}
          columns={[
            { key: "seller_username", label: "Seller" },
            { key: "amount", label: "Amount", numeric: true, render: (r) => fmtUsd(Math.abs(Number(r.amount || 0))) },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode || "live"} /> },
            { key: "description", label: "Method / Details" },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
            { key: "created_at", label: "Requested", render: (r) => fmtDate(r.created_at) },
            {
              key: "actions",
              label: "Action",
              sortable: false,
              render: (r) =>
                r.status === "pending" ? (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className="adm-btn adm-btn-primary text-xs py-1"
                      onClick={() =>
                        setConfirmState({
                          action: "approve_manual",
                          id: r.id,
                          title: `Approve ${fmtUsd(Math.abs(r.amount))} Withdrawal`,
                          description: "Debits the seller wallet atomically and marks the withdrawal settled.",
                        })
                      }
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="adm-btn adm-btn-danger text-xs py-1"
                      onClick={() =>
                        setConfirmState({
                          action: "reject_manual",
                          id: r.id,
                          title: "Reject Withdrawal Request",
                          description: "Leaves the seller's wallet untouched and sends a rejection notice.",
                          danger: true,
                        })
                      }
                    >
                      Reject
                    </button>
                  </div>
                ) : (
                  "—"
                ),
            },
          ]}
        />
      ) : tab === "connect" ? (
        <DataTable
          tableId="payouts-connect"
          rows={connectPayouts}
          exportFilename="connect-payouts.csv"
          columns={[
            { key: "seller_username", label: "Seller" },
            { key: "amount_usd", label: "Amount", numeric: true, render: (r) => fmtUsd(r.amount_usd) },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
            { key: "stripe_transfer_id", label: "Transfer ID", render: (r) => <span className="font-mono text-xs">{r.stripe_transfer_id || "—"}</span> },
            { key: "requested_at", label: "Requested", render: (r) => fmtDate(r.requested_at) },
          ]}
        />
      ) : tab === "accounts" ? (
        <DataTable
          tableId="payouts-accounts"
          rows={accounts}
          columns={[
            { key: "seller_username", label: "Seller" },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
            { key: "details_submitted", label: "Details Submitted", render: (r) => <StatusBadge value={r.details_submitted ? "verified" : "pending"} /> },
            { key: "payouts_enabled", label: "Payouts Enabled", render: (r) => <StatusBadge value={r.payouts_enabled ? "active" : "pending"} /> },
            { key: "updated_at", label: "Updated", render: (r) => fmtDate(r.updated_at) },
          ]}
        />
      ) : (
        <SectionCard title="Withdrawal Policy & Reserve Limits" subtitle="Enforced across seller withdrawal requests and Stripe Connect transfers">
          <form onSubmit={saveWithdrawalRules} className="grid sm:grid-cols-3 gap-4 max-w-3xl text-xs">
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Minimum Withdrawal (USD)</span>
              <input
                type="number"
                min="1"
                max="1000"
                className="adm-input w-full"
                value={wRules.min_withdrawal_usd}
                onChange={(e) => setRulesDraft({ ...wRules, min_withdrawal_usd: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Max Daily Limit (USD)</span>
              <input
                type="number"
                min="50"
                max="100000"
                className="adm-input w-full"
                value={wRules.max_daily_withdrawal_usd}
                onChange={(e) => setRulesDraft({ ...wRules, max_daily_withdrawal_usd: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>New Seller Reserve (days)</span>
              <input
                type="number"
                min="0"
                max="30"
                className="adm-input w-full"
                value={wRules.reserve_days_new_seller}
                onChange={(e) => setRulesDraft({ ...wRules, reserve_days_new_seller: e.target.value })}
              />
            </label>
            <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
              <input
                type="checkbox"
                checked={wRules.scheduled_payouts_enabled}
                onChange={(e) => setRulesDraft({ ...wRules, scheduled_payouts_enabled: e.target.checked })}
              />
              <span>Enable Weekly Scheduled Payouts ({wRules.schedule_day})</span>
            </label>
            <div className="flex justify-end">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                {busy ? "Saving..." : "Save Policy"}
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        danger={confirmState?.danger}
        minReasonLength={5}
        busy={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={decideManual}
      />
    </div>
  );
}
