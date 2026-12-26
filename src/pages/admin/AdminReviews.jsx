import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Flag, ShieldCheck, Star, Trash2 } from "lucide-react";
import { adminPost, fmtDate, useAdminData } from "../../lib/adminApi";
import {
  ConfirmDialog,
  DataTable,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminReviews() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("reviews", {}, reloadToken);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  const reviews = data?.reviews || [];
  const analytics = data?.analytics || {};

  async function moderateReview(reason) {
    if (!target) return;
    setBusy(true);
    try {
      await adminPost("reviews", {
        action: target.action,
        reviewId: target.review.id,
        reason,
      });
      toast.success(target.action === "remove" ? "Review removed with audit note." : "Review restored.");
      setTarget(null);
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
        title="Reviews & Feedback Moderation"
        subtitle="Audit verified purchase indicators, detect repeat-reviewer bursts, and moderate reviews with documented reasons."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Total Reviews" value={analytics.total || 0} icon={Star} />
        <StatCard label="Average Rating" value={`${analytics.avgRating || 0} / 5`} icon={ShieldCheck} tone="success" />
        <StatCard label="Flagged / Suspicious" value={analytics.flagged || 0} icon={Flag} tone={analytics.flagged ? "warning" : "neutral"} />
        <StatCard label="Removed" value={analytics.removed || 0} icon={Trash2} tone="danger" />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <DataTable
          tableId="reviews"
          rows={reviews}
          exportFilename="reviews.csv"
          searchPlaceholder="Search reviewer, seller, listing, comment..."
          searchFields={["reviewer_username", "seller_username", "listing_title", "comment"]}
          filters={[
            {
              key: "moderation_status",
              label: "Moderation",
              options: [
                { value: "active", label: "Active" },
                { value: "removed", label: "Removed" },
              ],
            },
            {
              key: "verified",
              label: "Purchase",
              match: (r, val) => (val === "verified" ? r.verified_purchase : !r.verified_purchase),
              options: [
                { value: "verified", label: "Verified Purchase" },
                { value: "unverified", label: "Unverified" },
              ],
            },
          ]}
          columns={[
            { key: "created_at", label: "Date", render: (r) => fmtDate(r.created_at) },
            { key: "reviewer_username", label: "Reviewer" },
            { key: "seller_username", label: "Seller" },
            { key: "rating", label: "Rating", numeric: true, render: (r) => <span className="font-semibold tabular-nums">{r.rating} / 5</span> },
            {
              key: "comment",
              label: "Comment",
              render: (r) => (
                <div className="max-w-xs">
                  <p className="text-xs truncate">{r.comment || "—"}</p>
                  <p className="text-[10px] truncate" style={{ color: "var(--adm-text-3)" }}>{r.listing_title}</p>
                </div>
              ),
            },
            {
              key: "verified_purchase",
              label: "Integrity",
              render: (r) => (
                <div className="flex flex-wrap gap-1">
                  <StatusBadge value={r.verified_purchase ? "verified" : "unverified"} tone={r.verified_purchase ? "success" : "warning"} />
                  {(r.flags || []).includes("repeat_reviewer_burst") && <StatusBadge value="burst" tone="danger" />}
                </div>
              ),
            },
            { key: "moderation_status", label: "Status", render: (r) => <StatusBadge value={r.moderation_status || "active"} /> },
            {
              key: "actions",
              label: "Action",
              sortable: false,
              render: (r) =>
                r.moderation_status === "removed" ? (
                  <button
                    type="button"
                    className="adm-btn text-xs py-1 px-2"
                    onClick={() => setTarget({ review: r, action: "restore" })}
                  >
                    Restore
                  </button>
                ) : (
                  <button
                    type="button"
                    className="adm-btn adm-btn-danger text-xs py-1 px-2"
                    onClick={() => setTarget({ review: r, action: "remove" })}
                  >
                    Remove
                  </button>
                ),
            },
          ]}
        />
      )}

      <ConfirmDialog
        key={target ? `${target.review.id}:${target.action}` : "closed"}
        open={Boolean(target)}
        title={target?.action === "remove" ? "Remove Marketplace Review" : "Restore Marketplace Review"}
        description="Moderation decisions are logged permanently with your staff ID and documented reason."
        danger={target?.action === "remove"}
        requireReason={target?.action === "remove"}
        minReasonLength={10}
        busy={busy}
        onCancel={() => setTarget(null)}
        onConfirm={moderateReview}
      />
    </div>
  );
}
