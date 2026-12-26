import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { AlertTriangle, CheckCircle2, EyeOff, Package, Sparkles, Trash2 } from "lucide-react";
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

export default function AdminListings() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("listings", {}, reloadToken);
  const [selectedIds, setSelectedIds] = useState([]);
  const [detail, setDetail] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [busy, setBusy] = useState(false);

  const listings = data?.listings || [];

  async function moderate(action, ids, reason = "") {
    setBusy(true);
    try {
      await adminPost("listings", { action, listingIds: ids, reason });
      toast.success(`Updated ${ids.length} listing(s).`);
      setSelectedIds([]);
      setConfirmState(null);
      setDetail(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Moderation failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Listings & Offer Moderation"
        subtitle="Review offers, run bulk moderation, inspect duplicate/prohibited/price anomaly flags, and manage featured placements."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Total Offers" value={listings.length} icon={Package} />
        <StatCard
          label="Active & Approved"
          value={listings.filter((l) => l.status === "active" && l.approval_status === "approved").length}
          icon={CheckCircle2}
          tone="success"
        />
        <StatCard
          label="Flagged / Reported"
          value={listings.filter((l) => l.flags.length > 0).length}
          icon={AlertTriangle}
          tone="danger"
        />
        <StatCard
          label="Featured Offers"
          value={listings.filter((l) => l.is_featured).length}
          icon={Sparkles}
          tone="warning"
        />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <DataTable
          tableId="listings"
          rows={listings}
          selectable
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          exportFilename="listings.csv"
          searchPlaceholder="Search title, seller, game..."
          searchFields={["title", "seller_username", "game_name", "id"]}
          filters={[
            {
              key: "approval_status",
              label: "Approval",
              options: [
                { value: "approved", label: "Approved" },
                { value: "pending", label: "Pending / Held" },
                { value: "rejected", label: "Rejected" },
              ],
            },
            {
              key: "flagged",
              label: "Risk Flags",
              options: [
                { value: "flagged", label: "Flagged only" },
                { value: "duplicate_title", label: "Duplicates" },
                { value: "prohibited_terms", label: "Prohibited Content" },
                { value: "price_anomaly", label: "Price Anomaly" },
              ],
              match: (r, v) => (v === "flagged" ? r.flags.length > 0 : r.flags.includes(v)),
            },
          ]}
          bulkActions={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="adm-btn adm-btn-primary text-xs"
                onClick={() => moderate("approve", selectedIds, "Bulk approved")}
              >
                Approve ({selectedIds.length})
              </button>
              <button
                type="button"
                className="adm-btn adm-btn-danger text-xs"
                onClick={() =>
                  setConfirmState({
                    action: "suspend",
                    ids: selectedIds,
                    title: `Suspend ${selectedIds.length} Listing(s)`,
                    description: "Selected listings will be hidden and sellers notified.",
                    danger: true,
                  })
                }
              >
                Suspend ({selectedIds.length})
              </button>
            </div>
          }
          onRowClick={setDetail}
          columns={[
            {
              key: "title",
              label: "Offer",
              render: (r) => (
                <div className="max-w-xs">
                  <p className="font-medium truncate">{r.title}</p>
                  <p className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>
                    {r.game_name} · {r.category_name}
                  </p>
                </div>
              ),
            },
            { key: "seller_username", label: "Seller" },
            {
              key: "price",
              label: "Price",
              numeric: true,
              render: (r) => fmtUsd(r.price),
            },
            { key: "quantity", label: "Stock", numeric: true, render: (r) => r.quantity ?? "—" },
            {
              key: "approval_status",
              label: "Status",
              render: (r) => (
                <div className="flex items-center gap-1">
                  <StatusBadge value={r.status} />
                  {r.approval_status !== "approved" && <StatusBadge value={r.approval_status} />}
                </div>
              ),
            },
            {
              key: "flags",
              label: "Flags",
              sortable: false,
              render: (r) =>
                r.flags.length === 0 ? (
                  <span style={{ color: "var(--adm-text-3)" }}>Clean</span>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {r.flags.map((f) => (
                      <StatusBadge key={f} value={f} tone="danger" />
                    ))}
                  </div>
                ),
            },
            { key: "created_at", label: "Created", render: (r) => fmtDate(r.created_at) },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(detail)}
        title={detail?.title || "Listing"}
        subtitle={`${detail?.game_name || ""} · Seller: ${detail?.seller_username || ""}`}
        onClose={() => setDetail(null)}
      >
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2.5">
              <StatCard label="Price" value={fmtUsd(detail.price)} />
              <StatCard label="Views / Sales" value={`${detail.views || 0} / ${detail.sales || 0}`} />
              <StatCard label="Stock" value={detail.quantity ?? "Single"} />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="adm-btn adm-btn-primary"
                disabled={busy}
                onClick={() => moderate("approve", [detail.id], "Approved after review")}
              >
                <CheckCircle2 size={13} /> Approve
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => moderate(detail.is_featured ? "unfeature" : "feature", [detail.id])}
              >
                <Sparkles size={13} /> {detail.is_featured ? "Unfeature" : "Feature (7d)"}
              </button>
              <button
                type="button"
                className="adm-btn"
                onClick={() =>
                  setConfirmState({
                    action: "suspend",
                    ids: [detail.id],
                    title: "Hold / Suspend Listing",
                    description: "Removes the listing from public marketplace search.",
                    danger: true,
                  })
                }
              >
                <EyeOff size={13} /> Hold
              </button>
              <button
                type="button"
                className="adm-btn adm-btn-danger"
                onClick={() =>
                  setConfirmState({
                    action: "remove",
                    ids: [detail.id],
                    title: "Remove Listing",
                    description: "Marks the listing rejected and removed.",
                    danger: true,
                  })
                }
              >
                <Trash2 size={13} /> Remove
              </button>
            </div>

            <div>
              <h3 className="font-semibold uppercase tracking-wider mb-1.5" style={{ color: "var(--adm-text-3)" }}>
                Description
              </h3>
              <p className="p-3 rounded-lg whitespace-pre-wrap leading-relaxed" style={{ background: "var(--adm-elevated)" }}>
                {detail.description || "No description provided."}
              </p>
            </div>
          </div>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        danger={confirmState?.danger}
        busy={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={(reason) => moderate(confirmState.action, confirmState.ids, reason)}
      />
    </div>
  );
}
