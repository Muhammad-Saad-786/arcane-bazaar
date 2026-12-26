import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Award, CheckCircle2, Clock, ShieldCheck, Store } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminSellers() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("sellers", {}, reloadToken);
  const [tab, setTab] = useState("all");
  const [selected, setSelected] = useState(null);
  const [controlsForm, setControlsForm] = useState({});
  const [confirmState, setConfirmState] = useState(null);
  const [busy, setBusy] = useState(false);

  const sellers = data?.sellers || [];
  const pendingKyc = data?.pendingVerifications || [];

  const openSeller = (s) => {
    setSelected(s);
    setControlsForm({
      customCommissionRate: s.controls?.custom_commission_rate ?? "",
      maxActiveListings: s.controls?.max_active_listings ?? "",
      payoutHold: Boolean(s.controls?.payout_hold),
      payoutHoldReason: s.controls?.payout_hold_reason || "",
      featuredSeller: Boolean(s.controls?.featured_seller),
      sellerBadge: s.controls?.seller_badge || "",
      sellingSuspendedUntil: s.controls?.selling_suspended_until
        ? String(s.controls.selling_suspended_until).slice(0, 16)
        : "",
    });
  };

  async function saveControls() {
    if (!selected) return;
    setBusy(true);
    try {
      await adminPost("sellers", {
        action: "update_controls",
        sellerId: selected.id,
        ...controlsForm,
        sellingSuspendedUntil: controlsForm.sellingSuspendedUntil
          ? new Date(controlsForm.sellingSuspendedUntil).toISOString()
          : "",
      });
      toast.success("Seller controls updated.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to update seller controls.");
    } finally {
      setBusy(false);
    }
  }

  async function handleKyc(action, reason) {
    if (!confirmState) return;
    setBusy(true);
    try {
      await adminPost("sellers", {
        action,
        sellerId: confirmState.sellerId,
        verificationId: confirmState.verificationId,
        reason,
      });
      toast.success(action === "approve_kyc" ? "Seller approved." : "Seller application rejected.");
      setConfirmState(null);
      setSelected(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "KYC decision failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Seller & KYC Management"
        subtitle="Verify seller identities, monitor SLA performance, set custom commissions, and manage payout holds."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Verified Sellers" value={sellers.filter((s) => s.verified_seller).length} icon={Store} tone="success" />
        <StatCard label="Pending KYC Queue" value={pendingKyc.length} icon={Clock} tone={pendingKyc.length ? "warning" : "neutral"} />
        <StatCard label="Payout Holds Active" value={sellers.filter((s) => s.controls?.payout_hold).length} icon={ShieldCheck} tone="danger" />
        <StatCard label="Featured Sellers" value={sellers.filter((s) => s.controls?.featured_seller).length} icon={Award} tone="info" />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "all", label: "All Sellers", count: sellers.length },
          { key: "kyc", label: "Pending KYC", count: pendingKyc.length },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "kyc" ? (
        <DataTable
          tableId="sellers-kyc"
          rows={pendingKyc}
          searchPlaceholder="Search seller ID or provider..."
          columns={[
            { key: "seller_id", label: "Seller ID", render: (r) => <span className="font-mono text-xs">{r.seller_id}</span> },
            { key: "provider", label: "Provider", render: (r) => <StatusBadge value={r.provider || "persona"} /> },
            { key: "seller_type", label: "Type", render: (r) => <span className="capitalize">{r.seller_type || "individual"}</span> },
            { key: "submitted_at", label: "Submitted", render: (r) => fmtDate(r.submitted_at) },
            {
              key: "actions",
              label: "Decision",
              sortable: false,
              render: (r) => (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="adm-btn adm-btn-primary text-xs py-1"
                    onClick={() =>
                      setConfirmState({
                        action: "approve_kyc",
                        sellerId: r.seller_id,
                        verificationId: r.id,
                        title: "Approve Seller KYC",
                        description: "Grants verified seller status and publishing permissions.",
                        requireReason: false,
                      })
                    }
                  >
                    <CheckCircle2 size={13} /> Approve
                  </button>
                  <button
                    type="button"
                    className="adm-btn adm-btn-danger text-xs py-1"
                    onClick={() =>
                      setConfirmState({
                        action: "reject_kyc",
                        sellerId: r.seller_id,
                        verificationId: r.id,
                        title: "Reject Seller KYC",
                        description: "Seller will be notified with your documented reason.",
                        danger: true,
                        requireReason: true,
                      })
                    }
                  >
                    Reject
                  </button>
                </div>
              ),
            },
          ]}
        />
      ) : (
        <DataTable
          tableId="sellers"
          rows={sellers}
          exportFilename="sellers.csv"
          searchPlaceholder="Search seller username or email..."
          searchFields={["username", "email", "id"]}
          onRowClick={openSeller}
          columns={[
            {
              key: "username",
              label: "Seller",
              render: (r) => (
                <div>
                  <p className="font-medium">
                    {r.username} {r.controls?.featured_seller && <StatusBadge value="Featured" tone="info" />}
                  </p>
                  <p className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>{r.email}</p>
                </div>
              ),
            },
            {
              key: "verified_seller",
              label: "KYC",
              render: (r) => <StatusBadge value={r.verified_seller && r.kyc_verified ? "verified" : "pending"} />,
            },
            {
              key: "revenue",
              label: "Net Earnings",
              numeric: true,
              sortValue: (r) => r.metrics.revenue,
              render: (r) => fmtUsd(r.metrics.revenue),
            },
            {
              key: "completion",
              label: "Completion",
              numeric: true,
              sortValue: (r) => r.metrics.completionRate,
              render: (r) => `${r.metrics.completionRate}% (${r.metrics.completed}/${r.metrics.total})`,
            },
            {
              key: "rating",
              label: "Rating",
              numeric: true,
              render: (r) => `${Number(r.rating || 0).toFixed(1)} / 5`,
            },
            {
              key: "connect",
              label: "Stripe Connect",
              render: (r) => (
                <StatusBadge
                  value={r.connect_accounts?.some((a) => a.payouts_enabled) ? "active" : "pending"}
                />
              ),
            },
            {
              key: "hold",
              label: "Payout Hold",
              render: (r) => <StatusBadge value={r.controls?.payout_hold ? "held" : "active"} />,
            },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        title={selected?.username || "Seller"}
        subtitle={`${selected?.email || ""} · ${selected?.active_listings || 0} active listings · Avg delivery ${selected?.delivery_time || "30"}m`}
        onClose={() => setSelected(null)}
        footer={
          <button type="button" className="adm-btn adm-btn-primary" disabled={busy} onClick={saveControls}>
            {busy ? "Saving..." : "Save Seller Controls"}
          </button>
        }
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2.5">
              <StatCard label="Net Revenue" value={fmtUsd(selected.metrics.revenue)} />
              <StatCard label="Completion" value={`${selected.metrics.completionRate}%`} />
              <StatCard label="Cancel Rate" value={`${selected.metrics.cancellationRate}%`} tone={selected.metrics.cancellationRate > 15 ? "danger" : "neutral"} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Custom Commission Rate (e.g. 0.05)</span>
                <input
                  className="adm-input w-full"
                  type="number"
                  step="0.005"
                  min="0"
                  max="0.5"
                  placeholder="Default tier"
                  value={controlsForm.customCommissionRate}
                  onChange={(e) => setControlsForm((f) => ({ ...f, customCommissionRate: e.target.value }))}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Max Active Listings Limit</span>
                <input
                  className="adm-input w-full"
                  type="number"
                  min="0"
                  placeholder="Unlimited"
                  value={controlsForm.maxActiveListings}
                  onChange={(e) => setControlsForm((f) => ({ ...f, maxActiveListings: e.target.value }))}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Seller Badge</span>
                <input
                  className="adm-input w-full"
                  placeholder="e.g. Top Merchant, Verified Pro"
                  value={controlsForm.sellerBadge}
                  onChange={(e) => setControlsForm((f) => ({ ...f, sellerBadge: e.target.value }))}
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Temporary Selling Suspension Until</span>
                <input
                  className="adm-input w-full"
                  type="datetime-local"
                  value={controlsForm.sellingSuspendedUntil}
                  onChange={(e) => setControlsForm((f) => ({ ...f, sellingSuspendedUntil: e.target.value }))}
                />
              </label>
            </div>

            <div className="space-y-2.5 p-3 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(controlsForm.featuredSeller)}
                  onChange={(e) => setControlsForm((f) => ({ ...f, featuredSeller: e.target.checked }))}
                />
                <span>Featured Seller Placement</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(controlsForm.payoutHold)}
                  onChange={(e) => setControlsForm((f) => ({ ...f, payoutHold: e.target.checked }))}
                />
                <span>Place Seller Payouts on Hold</span>
              </label>
              {controlsForm.payoutHold && (
                <input
                  className="adm-input w-full"
                  placeholder="Payout hold reason..."
                  value={controlsForm.payoutHoldReason}
                  onChange={(e) => setControlsForm((f) => ({ ...f, payoutHoldReason: e.target.value }))}
                />
              )}
            </div>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        danger={confirmState?.danger}
        requireReason={confirmState?.requireReason}
        busy={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={(reason) => handleKyc(confirmState.action, reason)}
      />
    </div>
  );
}
