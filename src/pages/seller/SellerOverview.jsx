import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Package, Layers, Star, Wallet, Clock3 } from "lucide-react";
import useSellerStore from "../../stores/useSellerStore";
import useAuthStore from "../../stores/useAuthStore";
import { useT } from "../../stores/useLanguageStore";
import ListingImage from "../../components/listings/ListingImage";
import SEO from "../../components/ui/SEO";

function Recent({ title, rows, to, orders = false, loading, error }) {
  const t = useT(),
    Icon = orders ? Package : Layers;
  return (
    <section className="rounded-xl border border-white/10 bg-[#19191f] min-w-0">
      <header className="px-4 py-3.5 flex items-center justify-between border-b border-white/10">
        <h2 className="text-sm font-semibold">{t(title)}</h2>
        <Link className="text-xs text-amber-300" to={to}>
          {t("View all")}
        </Link>
      </header>
      {error ? (
        <p role="alert" className="p-4">
          Couldn’t load orders.
        </p>
      ) : loading ? (
        <div role="status" className="m-4 h-24 rounded-lg bg-white/5 animate-pulse" />
      ) : !rows.length ? (
        <div className="py-10 flex flex-col gap-3 items-center text-sm text-zinc-400">
          <Icon size={23} />
          {orders ? (
            t("No orders yet")
          ) : (
            <Link to="/sell" className="text-amber-300">
              {t("Create listing")}
            </Link>
          )}
        </div>
      ) : (
        <div className="divide-y divide-white/5">
          {rows.slice(0, 5).map((item) => {
            const product = orders ? item.listing : item;
            return (
              <Link
                key={item.id}
                to={orders ? to + "?filter=" + item.status : to}
                className="flex items-center gap-3 px-4 py-3 hover:bg-white/5"
              >
                <span className="size-10 rounded-lg overflow-hidden bg-black/20 grid place-items-center shrink-0">
                  {product ? <ListingImage listing={product} /> : <Icon size={18} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm truncate">
                    {product?.title || "#" + item.id.slice(0, 8)}
                  </p>
                  <p className="text-xs text-zinc-400 truncate">
                    {orders ? item.buyer?.username : product?.game?.name}
                  </p>
                </div>
                <div className="text-end">
                  <p className="text-sm tabular-nums">
                    ${Number(orders ? item.amount : item.price).toFixed(2)}
                  </p>
                  <p className="text-xs capitalize text-zinc-400">
                    {item.approval_status === "pending" ? "Pending" : item.status}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}
export default function SellerOverview() {
  const t = useT(),
    {
      stats,
      orders,
      listings,
      fetchStats,
      fetchListings,
      fetchOrders,
      orderError,
      getSellerLevel,
    } = useSellerStore();
  const profile = useAuthStore((s) => s.profile);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    Promise.all([fetchStats(), fetchListings(), fetchOrders()]).finally(() =>
      setLoading(false),
    );
  }, [fetchStats, fetchListings, fetchOrders]);
  const metrics = [
    [
      "Revenue",
      stats.totalRevenue == null ? "—" : "$" + stats.totalRevenue.toFixed(2),
      Wallet,
      "revenue",
    ],
    ["Pending Action", stats.pendingOrders, Clock3, "orders?filter=pending"],
    ["Active listings", stats.activeListings, Layers, "listings"],
    ["Rating", Number(stats.avgRating) || "—", Star, "profile"],
  ];
  return (
    <div className="space-y-6">
      <SEO title={t("Dashboard")} />
      <header className="flex flex-wrap justify-between items-center gap-3">
        <h1>{t("Dashboard")}</h1>
        <Link
          className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white"
          to={"/seller/" + profile?.username}
        >
          {getSellerLevel().name} · {profile?.username}
          <ArrowUpRight size={15} />
        </Link>
      </header>
      <section className="grid grid-cols-2 md:grid-cols-4 border border-white/10 rounded-xl bg-[#19191f] overflow-hidden">
        {metrics.map(([label, value, Icon, path]) => (
          <Link
            key={path}
            to={"/seller-dashboard/" + path}
            className="p-4 md:p-5 hover:bg-white/5 border-e border-white/5 last:border-0"
          >
            <div className="text-xs text-zinc-400 flex items-center gap-2">
              <Icon size={15} />
              {t(label)}
            </div>
            <div className="mt-2 text-xl font-semibold tabular-nums">
              {loading ? "—" : value}
            </div>
          </Link>
        ))}
      </section>
      <div className="grid lg:grid-cols-2 gap-4">
        <Recent
          orders
          loading={loading}
          error={orderError}
          rows={orders}
          title="Recent orders"
          to="/seller-dashboard/orders"
        />
        <Recent
          loading={loading}
          rows={listings}
          title="Recent listings"
          to="/seller-dashboard/listings"
        />
      </div>
    </div>
  );
}
