import { useT } from "../../stores/useLanguageStore";
import {
  TrendingUp as LTrendingUp,
  Eye as LEye,
  Wallet as LWallet,
  CalendarDays as LCalendarDays,
} from "lucide-react";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { supabase } from "../../lib/supabase";
import useAuthStore from "../../stores/useAuthStore";
import { sellerReport } from "../../lib/sellerReports";
import GlassCard from "../../components/ui/GlassCard";
import Spinner from "../../components/ui/Spinner";

export default function Analytics() {
  const t = useT();
  const { user } = useAuthStore();
  const [analytics, setAnalytics] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const report = await sellerReport(user.id, controller.signal, true);
      let totalViews = 0;
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase
          .from("listings")
          .select("views")
          .eq("seller_id", user.id)
          .order("id")
          .range(from, from + 499)
          .abortSignal(controller.signal);
        if (error) throw error;
        totalViews += data.reduce((sum, item) => sum + Number(item.views || 0), 0);
        if (data.length < 500) break;
      }
      if (!controller.signal.aborted)
        setAnalytics({
          ...report,
          totalViews,
          totalSales: report.count,
          conversionRate: totalViews ? ((100 * report.count) / totalViews).toFixed(1) : 0,
          monthlySales: report.days.reduce((sum, day) => sum + day.count, 0),
        });
    }
    load().catch(() => {
      if (!controller.signal.aborted) setAnalytics(false);
    });
    return () => controller.abort();
  }, [user.id, attempt]);

  if (analytics === false)
    return (
      <p role="alert">
        Analytics couldn't load.{" "}
        <button
          className="text-amber-300 underline"
          onClick={() => {
            setAnalytics(null);
            setAttempt((n) => n + 1);
          }}
        >
          Retry
        </button>
      </p>
    );
  if (!analytics)
    return (
      <div className="flex justify-center py-20">
        <Spinner size="lg" />
      </div>
    );

  const peak = Math.max(1, ...analytics.days.map((day) => day.cents));
  const lastMonth = analytics.days.reduce((sum, day) => sum + day.cents, 0) / 100;
  const csv = [
    "Day (UTC),Completed orders,Revenue (USD)",
    ...analytics.days.map((day) =>
      [day.date, day.count, (day.cents / 100).toFixed(2)].join(","),
    ),
  ].join("\r\n");

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-extrabold text-white">
          {t("Analytics")}
        </h1>
        <p className="text-text-muted text-sm mt-1">
          Sales include completed USD orders with released payments.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: "Total Views",
            value: analytics?.totalViews?.toLocaleString() || "0",
            icon: LEye,
            color: "text-blue-400",
          },
          {
            label: "Total Sales",
            value: analytics?.totalSales || "0",
            icon: LWallet,
            color: "text-arcane-gold",
          },
          {
            label: "Conversion Rate",
            value: `${analytics?.conversionRate || 0}%`,
            icon: LTrendingUp,
            color: "text-green-400",
          },
          {
            label: "Sales in 30 days",
            value: analytics?.monthlySales || "0",
            icon: LCalendarDays,
            color: "text-purple-400",
          },
        ].map((stat, i) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 }}
          >
            <GlassCard className="p-4 text-start">
              <div className="text-zinc-400 mb-1">
                <stat.icon aria-hidden="true" size={18} className="inline-block" />
              </div>
              <div className={`text-xl font-extrabold ${stat.color}`}>{stat.value}</div>
              <div className="text-text-muted text-xs mt-1">{stat.label}</div>
            </GlassCard>
          </motion.div>
        ))}
      </div>

      <GlassCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Released revenue</h2>
            <p className="text-sm text-text-secondary">
              Last 30 days in UTC ·{" "}
              <strong className="text-amber-300">${lastMonth.toFixed(2)}</strong>
            </p>
          </div>
          <a
            download="arcane-revenue-30-days.csv"
            href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv)}
            className="btn-ghost text-sm"
          >
            Export CSV
          </a>
        </div>
        {lastMonth > 0 ? (
          <>
            <div className="flex h-40 items-end gap-1 mt-6 border-b border-white/10">
              {analytics.days.map((day) => (
                <div
                  key={day.date}
                  className="group relative flex-1 bg-amber-400 hover:bg-amber-200 rounded-t-sm min-h-0.5"
                  tabIndex={0}
                  role="img"
                  aria-label={day.date + " USD " + (day.cents / 100).toFixed(2)}
                  style={{ height: (100 * day.cents) / peak + "%" }}
                >
                  <span
                    className="hidden group-hover:block group-focus:block absolute bottom-full mb-2 z-10 bg-black text-white text-xs rounded-lg p-2 whitespace-nowrap shadow-lg"
                    style={day.date > analytics.days[14].date ? { right: 0 } : { left: 0 }}
                  >
                    {day.date} · ${(day.cents / 100).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex justify-between text-xs text-text-muted mt-2">
              <span>{analytics.days[0].date}</span>
              <span>Today</span>
            </div>
          </>
        ) : (
          <p className="my-8 text-text-secondary">No payments released in this period.</p>
        )}
        <p className="text-text-secondary text-sm mt-5">
          All time · ${analytics.total.toFixed(2)} from {analytics.buyers} distinct buyers
        </p>
      </GlassCard>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard className="p-5">
          <h2 className="text-lg font-semibold text-white mb-4">Top Games by Revenue</h2>
          {analytics?.topGames?.length === 0 ? (
            <p className="text-text-muted text-sm">No data yet</p>
          ) : (
            <div className="space-y-3">
              {analytics?.topGames.map(([game, revenue], i) => (
                <div key={game} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-text-muted w-6">{i + 1}</span>
                    <span className="text-white text-sm">{game}</span>
                  </div>
                  <span className="text-arcane-gold font-bold text-sm">
                    ${revenue.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="p-5">
          <h2 className="text-lg font-semibold text-white mb-4">
            Top Categories by Revenue
          </h2>
          {analytics?.topCategories?.length === 0 ? (
            <p className="text-text-muted text-sm">No data yet</p>
          ) : (
            <div className="space-y-3">
              {analytics?.topCategories.map(([cat, revenue], i) => (
                <div key={cat} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-text-muted w-6">{i + 1}</span>
                    <span className="text-white text-sm">{cat}</span>
                  </div>
                  <span className="text-arcane-gold font-bold text-sm">
                    ${revenue.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>
    </motion.div>
  );
}
