import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { AlertTriangle, Lock, ShieldCheck, Snowflake, Wallet } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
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

export default function AdminWallets() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("wallets", {}, reloadToken);
  const [tab, setTab] = useState("wallets");
  const [selected, setSelected] = useState(null);
  const [opForm, setOpForm] = useState({ action: "freeze", amount: "", mode: "live" });
  const [confirmOp, setConfirmOp] = useState(false);
  const [rulesDraft, setRulesDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const escrowRules = rulesDraft ?? {
    auto_release_hours: data?.escrowSettings?.auto_release_hours ?? 72,
    default_delivery_hours: data?.escrowSettings?.default_delivery_hours ?? 24,
    dispute_window_hours: data?.escrowSettings?.dispute_window_hours ?? 48,
    dual_control_threshold_usd: data?.escrowSettings?.dual_control_threshold_usd ?? 250,
  };

  async function saveEscrowRules(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("wallets", {
        action: "update_escrow_settings",
        settings: {
          auto_release_hours: Number(escrowRules.auto_release_hours),
          default_delivery_hours: Number(escrowRules.default_delivery_hours),
          dispute_window_hours: Number(escrowRules.dispute_window_hours),
          dual_control_threshold_usd: Number(escrowRules.dual_control_threshold_usd),
        },
      });
      toast.success("Escrow & dual-control policy updated.");
      setRulesDraft(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to update escrow rules.");
    } finally {
      setBusy(false);
    }
  }

  const wallets = data?.wallets || [];
  const held = data?.heldEscrowOrders || [];
  const ledger = data?.ledger || [];
  const approvals = data?.pendingApprovals || [];

  async function executeOp(reason) {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await adminPost("wallets", {
        action: opForm.action,
        userId: selected.user_id,
        amount: Number(opForm.amount),
        mode: opForm.mode,
        reason,
      });
      toast.success(
        res.queuedForApproval
          ? "High-value adjustment queued for second-admin dual-control approval."
          : "Wallet operation recorded in audit ledger.",
      );
      setConfirmOp(false);
      setSelected(null);
      setOpForm({ action: "freeze", amount: "", mode: "live" });
      reload();
    } catch (err) {
      toast.error(err?.message || "Wallet operation failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Wallets & Escrow Control"
        subtitle="Audit user balances (live, sandbox, frozen, reserved), monitor held escrow, and perform dual-control balance adjustments."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Live Balances" value={fmtUsd(wallets.reduce((s, w) => s + Number(w.balance || 0), 0))} icon={Wallet} tone="success" />
        <StatCard label="Sandbox Balances" value={fmtUsd(wallets.reduce((s, w) => s + Number(w.sandbox_balance || 0), 0))} icon={Wallet} tone="warning" />
        <StatCard label="Frozen Funds" value={fmtUsd(wallets.reduce((s, w) => s + Number(w.frozen_balance || 0), 0))} icon={Snowflake} tone="info" />
        <StatCard
          label="Escrow Held / Negative Alerts"
          value={`${fmtUsd(held.reduce((s, o) => s + Number(o.amount || 0), 0))} · ${data?.negativeBalances?.length || 0}`}
          sub={`${approvals.length} pending dual-control approvals`}
          icon={data?.negativeBalances?.length ? AlertTriangle : Lock}
          tone={data?.negativeBalances?.length ? "danger" : "neutral"}
        />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "wallets", label: "User Wallets", count: wallets.length },
          { key: "escrow", label: "Active Escrow", count: held.length },
          { key: "ledger", label: "Transaction Ledger", count: ledger.length },
          { key: "rules", label: "Auto-Release & Dual-Control Rules" },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "wallets" ? (
        <DataTable
          tableId="wallets"
          rows={wallets}
          exportFilename="wallets.csv"
          searchPlaceholder="Search username or email..."
          searchFields={["username", "email", "user_id"]}
          onRowClick={setSelected}
          columns={[
            {
              key: "username",
              label: "Account",
              render: (r) => (
                <div>
                  <p className="font-medium">{r.username}</p>
                  <p className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>{r.email}</p>
                </div>
              ),
            },
            { key: "balance", label: "Available (Live)", numeric: true, render: (r) => fmtUsd(r.balance) },
            { key: "sandbox_balance", label: "Sandbox", numeric: true, render: (r) => fmtUsd(r.sandbox_balance) },
            { key: "frozen_balance", label: "Frozen", numeric: true, render: (r) => fmtUsd(r.frozen_balance) },
            { key: "reserved_balance", label: "Reserved", numeric: true, render: (r) => fmtUsd(r.reserved_balance) },
            { key: "banned", label: "State", render: (r) => <StatusBadge value={r.negative_flag ? "negative" : r.banned ? "suspended" : "active"} tone={r.negative_flag ? "danger" : undefined} /> },
          ]}
        />
      ) : tab === "escrow" ? (
        <DataTable
          tableId="wallets-escrow"
          rows={held}
          columns={[
            { key: "id", label: "Order", render: (r) => <span className="font-mono">#{r.id.slice(0, 8)}</span> },
            { key: "amount", label: "Held Amount", numeric: true, render: (r) => fmtUsd(r.amount) },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode || "live"} /> },
            { key: "status", label: "Order State", render: (r) => <StatusBadge value={r.status} /> },
            { key: "created_at", label: "Held Since", render: (r) => fmtDate(r.created_at) },
          ]}
        />
      ) : tab === "ledger" ? (
        <DataTable
          tableId="wallets-ledger"
          rows={ledger}
          exportFilename="wallet-ledger.csv"
          columns={[
            { key: "type", label: "Type", render: (r) => <StatusBadge value={r.type} /> },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode || "live"} /> },
            { key: "amount", label: "Amount", numeric: true, render: (r) => fmtUsd(r.amount) },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
            { key: "reference", label: "Reference", render: (r) => <span className="font-mono text-xs">{r.reference || "—"}</span> },
            { key: "created_at", label: "Time", render: (r) => fmtDate(r.created_at) },
          ]}
        />
      ) : (
        <SectionCard
          title="Escrow Auto-Release & Approval Policy"
          subtitle="Adjustments above the dual-control threshold require independent second-admin approval in Staff & Access."
          actions={<ShieldCheck size={15} style={{ color: "var(--adm-success)" }} />}
        >
          <form onSubmit={saveEscrowRules} className="grid sm:grid-cols-2 gap-4 max-w-2xl text-xs">
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Auto-Release Window (hours)</span>
              <input
                type="number"
                min="6"
                max="336"
                className="adm-input w-full"
                value={escrowRules.auto_release_hours}
                onChange={(e) => setRulesDraft({ ...escrowRules, auto_release_hours: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Default Delivery SLA (hours)</span>
              <input
                type="number"
                min="1"
                max="168"
                className="adm-input w-full"
                value={escrowRules.default_delivery_hours}
                onChange={(e) => setRulesDraft({ ...escrowRules, default_delivery_hours: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Dispute Window (hours)</span>
              <input
                type="number"
                min="12"
                max="336"
                className="adm-input w-full"
                value={escrowRules.dispute_window_hours}
                onChange={(e) => setRulesDraft({ ...escrowRules, dispute_window_hours: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Dual-Control Approval Threshold (USD)</span>
              <input
                type="number"
                min="10"
                max="50000"
                className="adm-input w-full"
                value={escrowRules.dual_control_threshold_usd}
                onChange={(e) => setRulesDraft({ ...escrowRules, dual_control_threshold_usd: e.target.value })}
              />
            </label>
            <div className="sm:col-span-2 flex justify-end">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                {busy ? "Saving..." : "Save Escrow Policy"}
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      <DetailDrawer
        open={Boolean(selected)}
        title={`Wallet: ${selected?.username || ""}`}
        subtitle={`Live ${fmtUsd(selected?.balance)} · Sandbox ${fmtUsd(selected?.sandbox_balance)} · Frozen ${fmtUsd(selected?.frozen_balance)}`}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <p style={{ color: "var(--adm-text-2)" }}>
              Freeze suspicious funds or perform an audited balance adjustment. Live credits/debits ≥{" "}
              {fmtUsd(data?.escrowSettings?.dual_control_threshold_usd ?? 250)} automatically enter the dual-control approval queue.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span>Operation</span>
                <select className="adm-select w-full" value={opForm.action} onChange={(e) => setOpForm((f) => ({ ...f, action: e.target.value }))}>
                  <option value="freeze">Freeze Funds</option>
                  <option value="unfreeze">Unfreeze Funds</option>
                  <option value="credit">Audited Credit</option>
                  <option value="debit">Audited Debit</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Environment</span>
                <select className="adm-select w-full" value={opForm.mode} onChange={(e) => setOpForm((f) => ({ ...f, mode: e.target.value }))}>
                  <option value="live">Production (Live)</option>
                  <option value="sandbox">Sandbox (Test)</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span>Amount (USD)</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="adm-input w-full"
                placeholder="0.00"
                value={opForm.amount}
                onChange={(e) => setOpForm((f) => ({ ...f, amount: e.target.value }))}
              />
            </label>
            <button
              type="button"
              className="adm-btn adm-btn-primary w-full"
              disabled={!Number(opForm.amount) || Number(opForm.amount) <= 0}
              onClick={() => setConfirmOp(true)}
            >
              Review & Confirm Financial Action
            </button>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={confirmOp}
        title={`Confirm ${opForm.action.toUpperCase()} · ${fmtUsd(opForm.amount)} (${opForm.mode})`}
        description="Every financial mutation is permanently recorded with before/after balance snapshots."
        danger={opForm.action === "debit" || opForm.action === "freeze"}
        busy={busy}
        onCancel={() => setConfirmOp(false)}
        onConfirm={executeOp}
      />
    </div>
  );
}
