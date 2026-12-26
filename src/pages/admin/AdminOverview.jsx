import { useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Download,
  Lock,
  Scale,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Users,
} from "lucide-react";
import { exportToCsv, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  ErrorBlock,
  HorizontalBars,
  LoadingBlock,
  MiniBarChart,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

const RANGES = [
  ["1d", "24H"],
  ["7d", "7D"],
  ["30d", "30D"],
  ["90d", "90D"],
  ["365d", "1Y"],
];

export default function AdminOverview() {
  const { reloadToken } = useOutletContext();
  const [range, setRange] = useState("30d");
  const [mode, setMode] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [metric, setMetric] = useState("gmv");

  const { loading, data, error, reload } = useAdminData(
    "overview",
    { range, mode, from: customFrom, to: customTo },
    reloadToken,
  );

  const k = data?.kpis || {};

  return (
    <div className="space-y-5">
      <PageHeader
        title="Marketplace Overview"
        subtitle="Real-time revenue, escrow, risk, and marketplace operational KPIs."
        actions={
          <>
            <div className="flex items-center rounded-lg p-0.5" style={{ background: "var(--adm-surface)", border: "1px solid var(--adm-border)" }}>
              {RANGES.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setRange(key);
                    setCustomFrom("");
                    setCustomTo("");
                  }}
                  className="px-2.5 py-1 text-xs rounded-md font-medium cursor-pointer"
                  style={{
                    background: range === key && !customFrom ? "var(--adm-accent-soft)" : "transparent",
                    color: range === key && !customFrom ? "var(--adm-accent)" : "var(--adm-text-2)",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="date"
              aria-label="Start date"
              className="adm-input text-xs"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
            <input
              type="date"
              aria-label="End date"
              className="adm-input text-xs"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
            />
            <select
              aria-label="Environment"
              className="adm-select"
              value={mode}
              onChange={(e) => setMode(e.target.value)}
            >
              <option value="all">All Modes</option>
              <option value="live">Production Only</option>
              <option value="sandbox">Sandbox Only</option>
            </select>
            <button
              type="button"
              className="adm-btn"
              disabled={!data?.series?.length}
              onClick={() =>
                exportToCsv(
                  `marketplace-overview-${range}.csv`,
                  data.series,
                  [
                    { key: "label", label: "Period" },
                    { key: "gmv", label: "GMV (USD)" },
                    { key: "revenue", label: "Platform Revenue (USD)" },
                    { key: "orders", label: "Orders" },
                  ],
                )
              }
            >
              <Download size={14} /> Export Report
            </button>
          </>
        }
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock label="Loading overview metrics..." />
      ) : (
        <>
          {/* Primary Financial & Growth KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <StatCard
              label="Gross Merchandise Value"
              value={fmtUsd(k.gmv)}
              sub={`${k.totalOrders || 0} orders in period`}
              icon={TrendingUp}
              tone="warning"
            />
            <StatCard
              label="Platform Revenue"
              value={fmtUsd(k.platformRevenue)}
              sub={`Est. net profit ${fmtUsd(k.netProfit)}`}
              icon={Banknote}
              tone="success"
            />
            <StatCard
              label="Funds Held in Escrow"
              value={fmtUsd(k.heldEscrow)}
              sub={`Live wallets ${fmtUsd(k.walletTotals?.live)} · Sandbox ${fmtUsd(k.walletTotals?.sandbox)}`}
              icon={Lock}
              tone="info"
            />
            <StatCard
              label="Completion Rate"
              value={`${k.completionRate ?? 0}%`}
              sub={`${k.completedOrders || 0} completed · ${k.activeListings || 0} active offers`}
              icon={CheckCircle2}
              tone="success"
            />
          </div>

          {/* Users & Operational Attention Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
            <StatCard
              label="Registered Users"
              value={k.totalUsers || 0}
              sub={`${k.buyersCount || 0} buyers · ${k.sellersCount || 0} sellers`}
              icon={Users}
            />
            <StatCard
              label="Active / Online"
              value={k.activeUsers || 0}
              sub={`${k.onlineSellers || 0} sellers online now`}
              icon={ShoppingBag}
              tone="info"
            />
            <Link to="/admin/payouts" className="block">
              <StatCard
                label="Pending Payouts"
                value={k.pendingWithdrawalsCount || 0}
                sub={fmtUsd(k.pendingWithdrawalsUsd)}
                icon={Banknote}
                tone={k.pendingWithdrawalsCount > 0 ? "warning" : "neutral"}
              />
            </Link>
            <Link to="/admin/disputes" className="block">
              <StatCard
                label="Disputes & Tickets"
                value={`${k.openDisputes || 0} / ${k.openTickets || 0}`}
                sub={`${k.pendingKyc || 0} KYC pending`}
                icon={Scale}
                tone={k.openDisputes > 0 ? "danger" : "neutral"}
              />
            </Link>
            <Link to="/admin/trust" className="block">
              <StatCard
                label="Risk & Fraud Alerts"
                value={(k.suspiciousAlerts || 0) + (k.openChargebacks || 0)}
                sub={`${k.openReports || 0} reports · ${k.openChargebacks || 0} chargebacks`}
                icon={AlertTriangle}
                tone={k.suspiciousAlerts || k.openChargebacks ? "danger" : "success"}
              />
            </Link>
          </div>

          {/* Trend Chart & Live Activity Feed */}
          <div className="grid lg:grid-cols-3 gap-4">
            <SectionCard
              className="lg:col-span-2"
              title="Marketplace Volume & Revenue Trend"
              subtitle="Daily or monthly breakdown for the selected window."
              actions={
                <div className="flex gap-1">
                  {[
                    ["gmv", "GMV"],
                    ["revenue", "Revenue"],
                    ["orders", "Orders"],
                  ].map(([kKey, lbl]) => (
                    <button
                      key={kKey}
                      type="button"
                      className="adm-btn text-xs py-1 px-2.5"
                      style={
                        metric === kKey
                          ? { background: "var(--adm-accent-soft)", color: "var(--adm-accent)", borderColor: "transparent" }
                          : undefined
                      }
                      onClick={() => setMetric(kKey)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              }
            >
              <MiniBarChart
                data={data?.series || []}
                valueKey={metric}
                formatValue={(v) => (metric === "orders" ? `${v} orders` : fmtUsd(v))}
              />
            </SectionCard>

            <SectionCard title="Live Marketplace Activity" subtitle="Latest orders, disputes & KYC events">
              <div className="space-y-2.5 max-h-56 overflow-y-auto">
                {(data?.activityFeed || []).length === 0 ? (
                  <p className="text-xs py-8 text-center" style={{ color: "var(--adm-text-3)" }}>
                    No recent activity.
                  </p>
                ) : (
                  (data?.activityFeed || []).map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-start justify-between gap-2 pb-2 text-xs"
                      style={{ borderBottom: "1px solid var(--adm-border)" }}
                    >
                      <div className="min-w-0">
                        <p className="font-medium truncate">{ev.title}</p>
                        <p className="truncate mt-0.5" style={{ color: "var(--adm-text-2)" }}>
                          {ev.detail}
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        {ev.mode && <StatusBadge value={ev.mode} />}
                        <p className="text-[10px]" style={{ color: "var(--adm-text-3)" }}>
                          {fmtDate(ev.created_at)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </SectionCard>
          </div>

          {/* Breakdown Row: Top Games, Categories, Sellers, Regions */}
          <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-4">
            <SectionCard title="Top-Selling Games">
              <HorizontalBars items={data?.topGames || []} formatValue={fmtUsd} />
            </SectionCard>
            <SectionCard title="Top Categories">
              <HorizontalBars items={data?.topCategories || []} formatValue={fmtUsd} />
            </SectionCard>
            <SectionCard title="Top Sellers">
              <HorizontalBars
                items={(data?.topSellers || []).map((s) => ({ name: `${s.name} (${s.orders})`, value: s.gmv }))}
                formatValue={fmtUsd}
              />
            </SectionCard>
            <SectionCard title="Regional Sales Distribution" actions={<ShieldCheck size={14} style={{ color: "var(--adm-text-3)" }} />}>
              <HorizontalBars items={data?.regionDistribution || []} formatValue={fmtUsd} />
            </SectionCard>
          </div>
        </>
      )}
    </div>
  );
}
