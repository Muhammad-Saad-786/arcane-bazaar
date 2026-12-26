import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Award, Megaphone, Plus, Sparkles, Tag, Trash2 } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

const EMPTY_COUPON = {
  id: "",
  code: "",
  name: "",
  campaign_type: "coupon",
  discount_type: "percent",
  discount_value: 10,
  min_order_usd: 0,
  max_uses: "",
  ends_at: "",
  is_active: true,
};

export default function AdminMarketing() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("marketing", {}, reloadToken);
  const [tab, setTab] = useState("campaigns");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [couponForm, setCouponForm] = useState(EMPTY_COUPON);
  const [loyaltyUser, setLoyaltyUser] = useState({ userId: "", pointsDelta: "", reason: "" });
  const [busy, setBusy] = useState(false);

  const coupons = data?.coupons || [];
  const featured = data?.featuredListings || [];
  const loyaltyUsers = data?.topLoyaltyUsers || [];
  const activeCoupons = coupons.filter((c) => c.is_active).length;

  function openNewCoupon() {
    setCouponForm(EMPTY_COUPON);
    setDrawerOpen(true);
  }

  function openEditCoupon(c) {
    setCouponForm({
      id: c.id,
      code: c.code,
      name: c.name,
      campaign_type: c.campaign_type || "coupon",
      discount_type: c.discount_type || "percent",
      discount_value: c.discount_value,
      min_order_usd: c.min_order_usd || 0,
      max_uses: c.max_uses ?? "",
      ends_at: c.ends_at ? c.ends_at.slice(0, 16) : "",
      is_active: c.is_active !== false,
    });
    setDrawerOpen(true);
  }

  async function saveCoupon(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("marketing", {
        action: "upsert_coupon",
        coupon: {
          ...couponForm,
          ends_at: couponForm.ends_at ? new Date(couponForm.ends_at).toISOString() : "",
        },
      });
      toast.success("Campaign saved.");
      setDrawerOpen(false);
      reload();
    } catch (err) {
      toast.error(err?.message || "Could not save campaign.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteCoupon(id) {
    setBusy(true);
    try {
      await adminPost("marketing", { action: "delete_coupon", id });
      toast.success("Campaign deleted.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitLoyaltyAdjustment(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("marketing", {
        action: "adjust_loyalty",
        userId: loyaltyUser.userId.trim(),
        pointsDelta: Number(loyaltyUser.pointsDelta),
        reason: loyaltyUser.reason.trim(),
      });
      toast.success("Loyalty points adjusted.");
      setLoyaltyUser({ userId: "", pointsDelta: "", reason: "" });
      reload();
    } catch (err) {
      toast.error(err?.message || "Adjustment failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Marketing & Promotions"
        subtitle="Discount coupons, flash sales, cashback, referral & affiliate codes, sponsored listings, and loyalty points."
        actions={
          <button type="button" className="adm-btn adm-btn-primary" onClick={openNewCoupon}>
            <Plus size={14} /> New Campaign
          </button>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Active Campaigns" value={activeCoupons} sub={`${coupons.length} total`} icon={Tag} tone="success" />
        <StatCard label="Total Redemptions" value={coupons.reduce((s, c) => s + Number(c.used_count || 0), 0)} icon={Megaphone} tone="info" />
        <StatCard label="Featured Listings" value={featured.length} icon={Sparkles} tone="warning" />
        <StatCard label="Top Loyalty Holders" value={loyaltyUsers.length} icon={Award} />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "campaigns", label: "Coupons & Campaigns", count: coupons.length },
          { key: "featured", label: "Featured / Sponsored", count: featured.length },
          { key: "loyalty", label: "Loyalty Points", count: loyaltyUsers.length },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "campaigns" ? (
        <DataTable
          tableId="marketing-coupons"
          rows={coupons}
          exportFilename="campaigns.csv"
          searchPlaceholder="Search code, campaign name, type..."
          searchFields={["code", "name", "campaign_type"]}
          onRowClick={openEditCoupon}
          columns={[
            { key: "code", label: "Code", render: (r) => <span className="font-mono font-semibold">{r.code}</span> },
            { key: "name", label: "Campaign" },
            { key: "campaign_type", label: "Type", render: (r) => <StatusBadge value={r.campaign_type} /> },
            {
              key: "discount_value",
              label: "Offer",
              numeric: true,
              render: (r) => (r.discount_type === "percent" ? `${r.discount_value}% off` : `${fmtUsd(r.discount_value)} off`),
            },
            { key: "used_count", label: "Uses", numeric: true, render: (r) => `${r.used_count || 0}${r.max_uses ? ` / ${r.max_uses}` : ""}` },
            { key: "is_active", label: "Status", render: (r) => <StatusBadge value={r.is_active ? "active" : "cancelled"} /> },
            {
              key: "delete",
              label: "",
              sortable: false,
              render: (r) => (
                <button
                  type="button"
                  className="adm-btn p-1.5"
                  title="Delete campaign"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteCoupon(r.id);
                  }}
                >
                  <Trash2 size={13} />
                </button>
              ),
            },
          ]}
        />
      ) : tab === "featured" ? (
        <DataTable
          tableId="marketing-featured"
          rows={featured}
          searchPlaceholder="Search featured listings..."
          searchFields={["title"]}
          columns={[
            { key: "title", label: "Listing" },
            { key: "price", label: "Price", numeric: true, render: (r) => fmtUsd(r.price) },
            { key: "views", label: "Views", numeric: true },
            { key: "sales", label: "Sales", numeric: true },
            { key: "featured_until", label: "Featured Until", render: (r) => fmtDate(r.featured_until) },
          ]}
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2">
            <DataTable
              tableId="marketing-loyalty"
              rows={loyaltyUsers}
              searchPlaceholder="Search user..."
              searchFields={["username", "loyalty_tier"]}
              onRowClick={(u) => setLoyaltyUser((prev) => ({ ...prev, userId: u.id }))}
              columns={[
                { key: "username", label: "User" },
                { key: "loyalty_tier", label: "Tier", render: (r) => <StatusBadge value={r.loyalty_tier || "bronze"} /> },
                { key: "loyalty_points", label: "Points", numeric: true, render: (r) => Number(r.loyalty_points || 0).toLocaleString() },
              ]}
            />
          </div>
          <SectionCard title="Adjust Loyalty Points" subtitle="Click a user row or enter a user UUID">
            <form onSubmit={submitLoyaltyAdjustment} className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span>User ID</span>
                <input
                  required
                  className="adm-input w-full font-mono"
                  placeholder="UUID"
                  value={loyaltyUser.userId}
                  onChange={(e) => setLoyaltyUser({ ...loyaltyUser, userId: e.target.value })}
                />
              </label>
              <label className="block space-y-1">
                <span>Points Delta (+ to grant, - to deduct)</span>
                <input
                  required
                  type="number"
                  className="adm-input w-full"
                  placeholder="e.g. 500 or -200"
                  value={loyaltyUser.pointsDelta}
                  onChange={(e) => setLoyaltyUser({ ...loyaltyUser, pointsDelta: e.target.value })}
                />
              </label>
              <label className="block space-y-1">
                <span>Audit Reason</span>
                <input
                  required
                  className="adm-input w-full"
                  placeholder="Campaign bonus or manual correction"
                  value={loyaltyUser.reason}
                  onChange={(e) => setLoyaltyUser({ ...loyaltyUser, reason: e.target.value })}
                />
              </label>
              <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy}>
                Apply Adjustment
              </button>
            </form>
          </SectionCard>
        </div>
      )}

      <DetailDrawer
        open={drawerOpen}
        title={couponForm.id ? `Edit ${couponForm.code}` : "Create Promo Campaign"}
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={saveCoupon} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span>Promo Code</span>
              <input
                required
                disabled={Boolean(couponForm.id)}
                className="adm-input w-full font-mono uppercase"
                placeholder="WELCOME10"
                value={couponForm.code}
                onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span>Campaign Type</span>
              <select
                className="adm-select w-full"
                value={couponForm.campaign_type}
                onChange={(e) => setCouponForm({ ...couponForm, campaign_type: e.target.value })}
              >
                <option value="coupon">Discount Coupon</option>
                <option value="flash_sale">Flash Sale</option>
                <option value="cashback">Cashback</option>
                <option value="referral">Referral</option>
                <option value="new_user">New User Offer</option>
                <option value="affiliate">Affiliate</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span>Campaign Name</span>
            <input
              required
              className="adm-input w-full"
              placeholder="Spring Launch Promo"
              value={couponForm.name}
              onChange={(e) => setCouponForm({ ...couponForm, name: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span>Discount Type</span>
              <select
                className="adm-select w-full"
                value={couponForm.discount_type}
                onChange={(e) => setCouponForm({ ...couponForm, discount_type: e.target.value })}
              >
                <option value="percent">Percentage (%)</option>
                <option value="fixed">Fixed USD ($)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span>Value</span>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                className="adm-input w-full"
                value={couponForm.discount_value}
                onChange={(e) => setCouponForm({ ...couponForm, discount_value: e.target.value })}
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span>Min Order (USD)</span>
              <input
                type="number"
                min="0"
                className="adm-input w-full"
                value={couponForm.min_order_usd}
                onChange={(e) => setCouponForm({ ...couponForm, min_order_usd: e.target.value })}
              />
            </label>
            <label className="space-y-1">
              <span>Max Uses (blank = unlimited)</span>
              <input
                type="number"
                min="1"
                className="adm-input w-full"
                value={couponForm.max_uses}
                onChange={(e) => setCouponForm({ ...couponForm, max_uses: e.target.value })}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span>Expires At (optional)</span>
            <input
              type="datetime-local"
              className="adm-input w-full"
              value={couponForm.ends_at}
              onChange={(e) => setCouponForm({ ...couponForm, ends_at: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={couponForm.is_active}
              onChange={(e) => setCouponForm({ ...couponForm, is_active: e.target.checked })}
            />
            <span>Active immediately</span>
          </label>
          <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy}>
            {busy ? "Saving..." : "Save Campaign"}
          </button>
        </form>
      </DetailDrawer>
    </div>
  );
}
