import { useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { AlertTriangle, Clock, Lock, RotateCcw, ShoppingBag } from "lucide-react";
import { adminGet, adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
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

export default function AdminOrders() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("orders", {}, reloadToken);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [busy, setBusy] = useState(false);

  const orders = data?.orders || [];

  useEffect(() => {
    if (!selected?.id) return;
    let active = true;
    adminGet("orders", { orderId: selected.id })
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selected?.id]);

  async function extendDeadline(hours) {
    if (!selected) return;
    setBusy(true);
    try {
      await adminPost("orders", { action: "extend_deadline", orderId: selected.id, hours });
      toast.success(`Delivery deadline extended by ${hours}h.`);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to extend deadline.");
    } finally {
      setBusy(false);
    }
  }

  async function issueRefund(reason) {
    if (!selected) return;
    setBusy(true);
    try {
      await adminPost("orders", { action: "refund_order", orderId: selected.id, reason });
      toast.success("Order refunded and buyer notified.");
      setConfirmRefund(false);
      setSelected(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Refund failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Order Management"
        subtitle="Inspect order timelines, delivery proofs, trade chats, overdue orders, and perform manual escrow interventions."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Total Orders" value={orders.length} icon={ShoppingBag} />
        <StatCard label="Held in Escrow" value={orders.filter((o) => o.escrow_status === "held").length} icon={Lock} tone="warning" />
        <StatCard label="Overdue Delivery" value={orders.filter((o) => o.overdue).length} icon={Clock} tone="danger" />
        <StatCard label="Disputed" value={orders.filter((o) => o.status === "disputed").length} icon={AlertTriangle} tone="danger" />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <DataTable
          tableId="orders"
          rows={orders}
          exportFilename="orders.csv"
          searchPlaceholder="Search order ID, buyer, seller, Stripe PI..."
          searchFields={["id", "buyer_username", "seller_username", "listing_title", "stripe_payment_intent_id"]}
          filters={[
            {
              key: "status",
              label: "Status",
              options: [
                { value: "pending", label: "Pending" },
                { value: "accepted", label: "Accepted" },
                { value: "delivered", label: "Delivered" },
                { value: "completed", label: "Completed" },
                { value: "disputed", label: "Disputed" },
                { value: "cancelled", label: "Cancelled" },
              ],
            },
            {
              key: "payment_mode",
              label: "Mode",
              options: [
                { value: "live", label: "Production" },
                { value: "sandbox", label: "Sandbox" },
              ],
            },
            {
              key: "overdue",
              label: "SLA",
              options: [{ value: "yes", label: "Overdue only" }],
              match: (r, v) => (v === "yes" ? r.overdue : true),
            },
          ]}
          onRowClick={(r) => {
            setDetail(null);
            setSelected(r);
          }}
          columns={[
            {
              key: "id",
              label: "Order",
              render: (r) => (
                <div>
                  <span className="font-mono text-xs font-medium">#{r.id.slice(0, 8)}</span>
                  <p className="text-[11px] truncate max-w-[200px]" style={{ color: "var(--adm-text-3)" }}>
                    {r.listing_title}
                  </p>
                </div>
              ),
            },
            {
              key: "buyer_username",
              label: "Buyer → Seller",
              render: (r) => `${r.buyer_username} → ${r.seller_username}`,
            },
            {
              key: "amount",
              label: "Amount",
              numeric: true,
              render: (r) => fmtUsd(r.amount),
            },
            {
              key: "payment_method",
              label: "Payment",
              render: (r) => (
                <div className="flex gap-1">
                  <StatusBadge value={r.payment_method || "wallet"} />
                  <StatusBadge value={r.payment_mode || "live"} />
                </div>
              ),
            },
            {
              key: "status",
              label: "Order / Escrow",
              render: (r) => (
                <div className="flex gap-1 items-center">
                  <StatusBadge value={r.status} />
                  {r.overdue && <StatusBadge value="overdue" tone="danger" />}
                </div>
              ),
            },
            { key: "created_at", label: "Placed", render: (r) => fmtDate(r.created_at) },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        title={selected ? `Order #${selected.id.slice(0, 8)}` : "Order"}
        subtitle={`${selected?.listing_title || ""} · ${fmtUsd(selected?.amount)} (${selected?.payment_method || "wallet"} / ${selected?.payment_mode || "live"})`}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-2">
              {["pending", "accepted"].includes(selected.status) && (
                <button type="button" className="adm-btn" disabled={busy} onClick={() => extendDeadline(24)}>
                  <Clock size={13} /> Extend Deadline +24h
                </button>
              )}
              {selected.escrow_status === "held" && (
                <button
                  type="button"
                  className="adm-btn adm-btn-danger"
                  disabled={busy}
                  onClick={() => setConfirmRefund(true)}
                >
                  <RotateCcw size={13} /> Cancel & Refund ({selected.payment_method === "card" ? "Stripe Card" : "Wallet"})
                </button>
              )}
            </div>

            {selected.stripe_payment_intent_id && (
              <div className="p-3 rounded-lg space-y-1" style={{ background: "var(--adm-elevated)" }}>
                <p>PaymentIntent: <span className="font-mono">{selected.stripe_payment_intent_id}</span></p>
                {selected.three_d_secure_status && <p>3D Secure: <StatusBadge value={selected.three_d_secure_status} /></p>}
                {selected.stripe_refund_id && <p>Stripe Refund: <span className="font-mono">{selected.stripe_refund_id}</span></p>}
              </div>
            )}

            {detail?.proofSignedUrl && (
              <div>
                <h3 className="font-semibold uppercase tracking-wider mb-1.5" style={{ color: "var(--adm-text-3)" }}>
                  Delivery Proof Screenshot
                </h3>
                <a href={detail.proofSignedUrl} target="_blank" rel="noopener noreferrer">
                  <img
                    src={detail.proofSignedUrl}
                    alt="Delivery proof"
                    className="max-h-56 rounded-lg border"
                    style={{ borderColor: "var(--adm-border)" }}
                  />
                </a>
                {selected.delivery_note && (
                  <p className="mt-2 p-2.5 rounded-lg font-mono whitespace-pre-wrap" style={{ background: "var(--adm-elevated)" }}>
                    {selected.delivery_note}
                  </p>
                )}
              </div>
            )}

            <div>
              <h3 className="font-semibold uppercase tracking-wider mb-1.5" style={{ color: "var(--adm-text-3)" }}>
                Escrow Timeline
              </h3>
              <div className="space-y-1.5">
                {(detail?.escrow || []).map((e) => (
                  <div key={e.id} className="flex justify-between p-2 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
                    <span><strong>{e.action}</strong> — {e.details}</span>
                    <span style={{ color: "var(--adm-text-3)" }}>{fmtDate(e.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="font-semibold uppercase tracking-wider mb-1.5" style={{ color: "var(--adm-text-3)" }}>
                Order Trade Chat ({detail?.messages?.length || 0})
              </h3>
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {(detail?.messages || []).map((m) => (
                  <div key={m.id} className="p-2 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
                    <div className="flex justify-between text-[10px] mb-0.5" style={{ color: "var(--adm-text-3)" }}>
                      <span>{m.sender_id === selected.buyer_id ? `Buyer (${selected.buyer_username})` : `Seller (${selected.seller_username})`}</span>
                      <span>{fmtDate(m.created_at)}</span>
                    </div>
                    <p>{m.content}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={confirmRefund}
        title="Confirm Admin Order Refund"
        description={
          selected?.payment_method === "card"
            ? `Issues an immediate ${fmtUsd(selected.amount)} Stripe refund back to the buyer's card.`
            : `Credits ${fmtUsd(selected?.amount)} back to the buyer's wallet and cancels the order.`
        }
        confirmLabel="Issue Refund"
        danger
        busy={busy}
        onCancel={() => setConfirmRefund(false)}
        onConfirm={issueRefund}
      />
    </div>
  );
}
