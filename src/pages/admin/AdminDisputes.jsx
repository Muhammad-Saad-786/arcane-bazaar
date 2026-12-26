import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { CheckCircle2, Clock, Scale, ShieldAlert } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminDisputes() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("disputes", {}, reloadToken);
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState("");
  const [confirmAction, setConfirmAction] = useState(null);
  const [busy, setBusy] = useState(false);

  const disputes = data?.disputes || [];
  const templates = data?.templates || [];
  const staffMembers = data?.staffMembers || [];
  const analytics = data?.analytics || {};

  async function assign(updates) {
    if (!selected) return;
    setBusy(true);
    try {
      await adminPost("disputes", {
        action: "assign",
        disputeId: selected.id,
        orderId: selected.order_id,
        ...updates,
      });
      toast.success("Dispute assignment updated.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Assignment failed.");
    } finally {
      setBusy(false);
    }
  }

  async function resolveDispute(reasonText) {
    if (!selected || !confirmAction) return;
    setBusy(true);
    try {
      await adminPost("disputes", {
        action: confirmAction,
        disputeId: selected.id,
        orderId: selected.order_id,
        note: reasonText || note,
      });
      toast.success(confirmAction === "resolve_refund" ? "Buyer refunded." : "Escrow released to seller.");
      setConfirmAction(null);
      setSelected(null);
      setNote("");
      reload();
    } catch (err) {
      toast.error(err?.message || "Resolution failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dispute Resolution Center"
        subtitle="Investigate buyer/seller statements, assign staff, request evidence, and settle escrow refunds or releases."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Open Disputes" value={analytics.open || 0} icon={Scale} tone={analytics.open ? "danger" : "success"} />
        <StatCard label="Resolved" value={analytics.resolved || 0} icon={CheckCircle2} tone="success" />
        <StatCard label="Avg Resolution Time" value={`${analytics.avgResolutionHours || 0}h`} icon={Clock} tone="info" />
        <StatCard label="Open Appeals" value={(data?.appeals || []).length} icon={ShieldAlert} tone="warning" />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <DataTable
          tableId="disputes"
          rows={disputes}
          exportFilename="disputes.csv"
          searchPlaceholder="Search reason, buyer, seller, order ID..."
          searchFields={["reason", "buyer_username", "seller_username", "order_id"]}
          filters={[
            {
              key: "status",
              label: "Status",
              options: [
                { value: "open", label: "Open" },
                { value: "resolved", label: "Resolved" },
              ],
            },
          ]}
          onRowClick={(r) => {
            setSelected(r);
            setNote("");
          }}
          columns={[
            { key: "order_id", label: "Order", render: (r) => <span className="font-mono">#{String(r.order_id).slice(0, 8)}</span> },
            { key: "buyer_username", label: "Parties", render: (r) => `${r.buyer_username} vs ${r.seller_username}` },
            { key: "amount", label: "Amount", numeric: true, render: (r) => fmtUsd(r.order?.amount) },
            { key: "reason", label: "Reason", render: (r) => <span className="truncate max-w-[220px] block">{r.reason}</span> },
            { key: "priority", label: "Priority", render: (r) => <StatusBadge value={r.assignment?.escalated ? "urgent" : r.assignment?.priority || "normal"} /> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.safety_outcome || r.status} /> },
            { key: "created_at", label: "Opened", render: (r) => fmtDate(r.created_at) },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        title={selected ? `Dispute · Order #${String(selected.order_id).slice(0, 8)}` : "Dispute"}
        subtitle={`${selected?.buyer_username} vs ${selected?.seller_username} · ${fmtUsd(selected?.order?.amount)} (${selected?.order?.payment_method || "wallet"})`}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <select
                className="adm-select"
                value={selected.assignment?.assigned_to || ""}
                onChange={(e) => assign({ assignedTo: e.target.value })}
              >
                <option value="">Assign staff member…</option>
                {staffMembers.map((s) => (
                  <option key={s.id} value={s.id}>{s.username}</option>
                ))}
              </select>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  className="adm-btn flex-1"
                  disabled={busy}
                  onClick={() => assign({ evidenceRequested: true })}
                >
                  Request Evidence
                </button>
                <button
                  type="button"
                  className="adm-btn"
                  disabled={busy}
                  onClick={() => assign({ escalated: !selected.assignment?.escalated, priority: "urgent" })}
                >
                  {selected.assignment?.escalated ? "Unescalate" : "Escalate"}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-lg space-y-1" style={{ background: "var(--adm-elevated)" }}>
              <p className="font-semibold">{selected.reason}</p>
              <p style={{ color: "var(--adm-text-2)" }}>{selected.description}</p>
            </div>

            <div>
              <h3 className="font-semibold uppercase tracking-wider mb-1.5" style={{ color: "var(--adm-text-3)" }}>
                Party Statements ({selected.statements?.length || 0})
              </h3>
              <div className="space-y-1.5">
                {(selected.statements || []).map((st) => (
                  <div key={st.id} className="p-2.5 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
                    <div className="flex justify-between text-[10px] mb-1" style={{ color: "var(--adm-text-3)" }}>
                      <span>{st.author === selected.buyer_id ? "Buyer" : "Seller"}</span>
                      <span>{fmtDate(st.created_at)}</span>
                    </div>
                    <p>{st.body}</p>
                  </div>
                ))}
              </div>
            </div>

            {selected.status === "open" && (
              <div className="space-y-2.5 pt-3" style={{ borderTop: "1px solid var(--adm-border)" }}>
                <label className="block space-y-1">
                  <span>Resolution Template</span>
                  <select className="adm-select w-full" value="" onChange={(e) => e.target.value && setNote(e.target.value)}>
                    <option value="">Insert template…</option>
                    {templates.map((tpl, i) => (
                      <option key={i} value={tpl}>{tpl.slice(0, 75)}…</option>
                    ))}
                  </select>
                </label>
                <textarea
                  rows={3}
                  className="adm-textarea w-full"
                  placeholder="Shared resolution explanation (min 10 characters)..."
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="adm-btn adm-btn-danger flex-1"
                    disabled={busy || note.trim().length < 10}
                    onClick={() => setConfirmAction("resolve_refund")}
                  >
                    Refund Buyer ({selected.order?.payment_method === "card" ? "Stripe Card" : "Wallet"})
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn-primary flex-1"
                    disabled={busy || note.trim().length < 10}
                    onClick={() => setConfirmAction("resolve_release")}
                  >
                    Release to Seller
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction === "resolve_refund" ? "Confirm Dispute Refund" : "Confirm Escrow Release"}
        description="Moves the full escrow amount immediately and closes this dispute permanently."
        danger={confirmAction === "resolve_refund"}
        requireReason={false}
        busy={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => resolveDispute(note)}
      />
    </div>
  );
}
