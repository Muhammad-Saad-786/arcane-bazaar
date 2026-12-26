import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  FilePenLine as LFilePenLine,
  RefreshCw as LRefreshCw,
  Zap as LZap,
  Map as LMap,
  Gamepad2 as LGamepad2,
  Hourglass as LHourglass,
  Gem as LGem,
} from "lucide-react";
import { HiOutlineGift, HiOutlineCheck, HiOutlineLockClosed } from "react-icons/hi";
import { useT } from "../../stores/useLanguageStore";
import useLoyaltyStore, {
  LOYALTY_TIERS,
  getNextTierForPoints,
  getProgressForPoints,
  getTierForPoints,
} from "../../stores/useLoyaltyStore";
import useAuthStore from "../../stores/useAuthStore";
import useWalletStore from "../../stores/useWalletStore";
import GlassCard from "../../components/ui/GlassCard";
import Button from "../../components/ui/Button";
import SEO from "../../components/ui/SEO";
import LoyaltyImage from "/public/icons/pages/points.png";

const ACHIEVEMENT_DEFS = [
  { id: "critic", title: "Critic", desc: "Write a verified review for a seller", target: 1, points: 300, icon: LFilePenLine },
  { id: "trader", title: "Master Trader", desc: "Complete 2 marketplace orders", target: 2, points: 400, icon: LRefreshCw },
  { id: "speed", title: "Speedrunner", desc: "Complete 2 orders within 30 days", target: 2, points: 500, icon: LZap },
  { id: "explorer", title: "Explorer", desc: "Complete orders across 2 categories", target: 2, points: 400, icon: LMap },
  { id: "collector", title: "Collector", desc: "Buy from 5 different games", target: 5, points: 600, icon: LGamepad2 },
  { id: "veteran", title: "Veteran", desc: "Member for 180+ days", target: 180, points: 500, icon: LHourglass },
  { id: "spender", title: "Big Spender", desc: "Spend $500+ total in completed orders", target: 500, points: 1000, icon: LGem },
];

export default function Loyalty() {
  const t = useT();
  const profile = useAuthStore((s) => s.profile);
  const activeMode = useWalletStore((s) => s.activeMode);
  const { summary, loading, error, busyAction, fetchSummary, claimAchievement, redeemPoints } =
    useLoyaltyStore();
  const [activeTab, setActiveTab] = useState("overview");
  const [redeemPts, setRedeemPts] = useState(1000);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  const points = Number(summary?.points ?? profile?.loyalty_points ?? 0);
  const currentTier = getTierForPoints(points, summary?.tier ?? profile?.loyalty_tier);
  const currentTierIndex = LOYALTY_TIERS.findIndex((tier) => tier.key === currentTier.key);
  const nextTierData = getNextTierForPoints(points);
  const progress = getProgressForPoints(points);
  const pointsPerDollar = Number(summary?.points_per_dollar || 1000);
  const maxRedeemablePts = Math.floor(points / pointsPerDollar) * pointsPerDollar;
  const redeemableUsd = maxRedeemablePts / pointsPerDollar;

  const metrics = summary?.metrics || {};
  const claimedSet = new Set(summary?.claimed || []);
  const ledger = summary?.ledger || [];
  const completedAchCount = ACHIEVEMENT_DEFS.filter((a) => claimedSet.has(a.id)).length;
  const CurrentIcon = currentTier.icon;
  const NextIcon = nextTierData?.icon;

  const effectiveRedeem = Math.min(Math.max(pointsPerDollar, redeemPts), Math.max(pointsPerDollar, maxRedeemablePts));

  return (
    <>
      <SEO title="Loyalty Program" />
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6 max-w-full mx-auto">
        {/* Header */}
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-arcane-purple/20 via-arcane-dark to-arcane-gold/10 p-6 sm:p-10 border border-arcane-border">
          <div className="relative z-10">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-white">
                  {t("Loyalty")}
                </h1>
                <p className="text-text-muted mt-1">
                  Earn 10 points per $1 spent on completed orders, claim achievements, and redeem store credit.
                </p>
              </div>
              <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full ${currentTier.bg} ${currentTier.color}`}>
                <CurrentIcon aria-hidden="true" size={18} />
                <span className="font-semibold">{currentTier.name} Rank</span>
              </div>
            </div>

            {nextTierData && (
              <div className="mt-6 p-4 rounded-xl bg-arcane-dark/60 border border-arcane-border">
                <div className="flex items-center justify-between mb-2 text-sm">
                  <span className="text-white font-medium">{currentTier.name}</span>
                  <span className="text-white font-medium">{nextTierData.name}</span>
                </div>
                <div className="w-full h-3 bg-arcane-border rounded-full overflow-hidden">
                  <div
                    className="h-full bg-arcane-gold rounded-full transition-all duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="text-sm text-arcane-gold mt-2 font-medium flex items-center gap-1.5">
                  <span>{nextTierData.pointsNeeded.toLocaleString()} points left until {nextTierData.name}</span>
                  {NextIcon && <NextIcon aria-hidden="true" size={16} />}
                </p>
              </div>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-xl border border-danger/40 bg-danger/10 text-sm text-danger flex justify-between items-center">
            <span>{error}</span>
            <button type="button" onClick={fetchSummary} className="underline text-xs">Retry</button>
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-arcane-border pb-2">
          {[
            { key: "overview", label: "Overview & Redeem" },
            { key: "achievements", label: `Achievements (${completedAchCount}/${ACHIEVEMENT_DEFS.length})` },
            { key: "history", label: `History (${ledger.length})` },
            { key: "tiers", label: "Ranks" },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all hover:cursor-pointer ${
                activeTab === tab.key
                  ? "bg-arcane-gold text-arcane-dark"
                  : "text-text-secondary hover:text-white bg-arcane-surface"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Overview & Redemption Tab */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            <GlassCard className="p-6 text-center">
              <div className="w-28 h-28 mx-auto mb-2">
                <img src={LoyaltyImage} alt="Loyalty Program" className="w-full h-full object-contain" />
              </div>
              <p className="text-3xl font-extrabold text-white tabular-nums">
                {loading && !summary ? "..." : points.toLocaleString()}
              </p>
              <p className="text-text-muted text-sm">Available Loyalty Points</p>
              <p className="text-text-muted text-xs mt-1.5">
                Every {pointsPerDollar.toLocaleString()} points = $1.00 USD instant wallet credit
              </p>

              {maxRedeemablePts >= pointsPerDollar ? (
                <div className="mt-5 max-w-md mx-auto p-4 rounded-xl bg-arcane-surface border border-arcane-border space-y-3">
                  <div className="flex items-center justify-center gap-2 text-arcane-gold text-sm font-semibold">
                    <HiOutlineGift className="w-4 h-4" />
                    <span>Up to ${redeemableUsd.toFixed(2)} USD Store Credit Ready</span>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {[1000, 2000, 5000, maxRedeemablePts]
                      .filter((v, i, arr) => v >= pointsPerDollar && v <= maxRedeemablePts && arr.indexOf(v) === i)
                      .map((pts) => (
                        <button
                          key={pts}
                          type="button"
                          onClick={() => setRedeemPts(pts)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            effectiveRedeem === pts
                              ? "border-arcane-gold bg-arcane-gold/15 text-arcane-gold"
                              : "border-arcane-border text-text-secondary hover:text-white"
                          }`}
                        >
                          {pts.toLocaleString()} pts (${(pts / pointsPerDollar).toFixed(2)})
                        </button>
                      ))}
                  </div>
                  <Button
                    variant="gold"
                    size="sm"
                    className="w-full justify-center"
                    disabled={busyAction === "redeem"}
                    onClick={() => redeemPoints(effectiveRedeem, activeMode)}
                  >
                    {busyAction === "redeem"
                      ? "Crediting Wallet..."
                      : `Redeem ${effectiveRedeem.toLocaleString()} pts for $${(effectiveRedeem / pointsPerDollar).toFixed(2)} ${activeMode === "sandbox" ? "(Sandbox)" : ""}`}
                  </Button>
                </div>
              ) : (
                <p className="mt-3 text-xs text-arcane-gold">
                  Collect {(pointsPerDollar - points).toLocaleString()} more points to redeem your first $1.00 USD!
                </p>
              )}
            </GlassCard>

            <GlassCard className="p-6">
              <h2 className="text-lg font-semibold text-white mb-4">How it Works</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  { step: "1", title: "Buy & Earn Automatically", desc: "Earn 10 points for every $1 spent when your order completes." },
                  { step: "2", title: "Claim Achievements", desc: "Unlock bonus milestones from reviews, orders, and game variety." },
                  { step: "3", title: "Redeem to Wallet", desc: "Convert 1,000 points into $1.00 instant wallet store credit." },
                ].map((item) => (
                  <div key={item.step} className="p-4 rounded-xl bg-arcane-surface text-center border border-arcane-border">
                    <div className="w-8 h-8 rounded-full bg-arcane-purple/20 text-arcane-purple flex items-center justify-center mx-auto mb-2 text-sm font-bold">
                      {item.step}
                    </div>
                    <h3 className="text-white font-medium text-sm">{item.title}</h3>
                    <p className="text-text-muted text-xs mt-1">{item.desc}</p>
                  </div>
                ))}
              </div>
            </GlassCard>
          </div>
        )}

        {/* Achievements Tab */}
        {activeTab === "achievements" && (
          <GlassCard className="p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-white">Achievements</h2>
              <span className="text-sm text-text-muted">
                {completedAchCount} / {ACHIEVEMENT_DEFS.length} claimed
              </span>
            </div>
            <div className="space-y-3">
              {ACHIEVEMENT_DEFS.map((ach) => {
                const stat = metrics[ach.id] || { progress: 0, target: ach.target, points: ach.points };
                const prog = Math.min(stat.progress || 0, stat.target || ach.target);
                const pct = Math.min(100, Math.round((prog / Math.max(1, stat.target || ach.target)) * 100));
                const claimed = claimedSet.has(ach.id);
                const eligible = !claimed && (stat.progress || 0) >= (stat.target || ach.target);
                const Icon = ach.icon;
                return (
                  <div
                    key={ach.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 rounded-xl bg-arcane-surface border border-arcane-border"
                  >
                    <div className="flex items-center gap-3.5 flex-1 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-arcane-elevated flex items-center justify-center flex-shrink-0">
                        <Icon aria-hidden="true" size={18} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="text-white font-medium text-sm">{ach.title}</h3>
                        <p className="text-text-muted text-xs">{ach.desc}</p>
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-arcane-border overflow-hidden max-w-xs">
                            <div className="h-full bg-arcane-gold rounded-full" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="text-[11px] text-text-muted tabular-nums">
                            {prog} / {stat.target || ach.target}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <span className="text-arcane-gold text-sm font-semibold tabular-nums">
                        +{ach.points} pts
                      </span>
                      {claimed ? (
                        <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-success/15 text-success">
                          <HiOutlineCheck className="w-4 h-4" /> Claimed
                        </span>
                      ) : eligible ? (
                        <Button
                          variant="gold"
                          size="sm"
                          disabled={busyAction === `claim:${ach.id}`}
                          onClick={() => claimAchievement(ach.id)}
                        >
                          {busyAction === `claim:${ach.id}` ? "Claiming..." : "Claim"}
                        </Button>
                      ) : (
                        <span className="text-xs text-text-muted">In progress</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>
        )}

        {/* History Tab */}
        {activeTab === "history" && (
          <GlassCard className="p-6">
            <h2 className="text-lg font-semibold text-white mb-4">Points Ledger</h2>
            {ledger.length === 0 ? (
              <p className="text-text-muted text-sm text-center py-8">
                Complete your first order or claim an achievement to start earning points.
              </p>
            ) : (
              <div className="divide-y divide-arcane-border">
                {ledger.map((row) => {
                  const positive = Number(row.points_delta) >= 0;
                  return (
                    <div key={row.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                      <div className="min-w-0">
                        <p className="text-white font-medium truncate">{row.description}</p>
                        <p className="text-xs text-text-muted">
                          {new Date(row.created_at).toLocaleString()}
                        </p>
                      </div>
                      <span className={`font-bold tabular-nums shrink-0 ${positive ? "text-success" : "text-danger"}`}>
                        {positive ? "+" : ""}
                        {Number(row.points_delta).toLocaleString()} pts
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        )}

        {/* Tiers Tab */}
        {activeTab === "tiers" && (
          <div className="space-y-3">
            {LOYALTY_TIERS.map((tier, i) => {
              const Icon = tier.icon;
              return (
                <GlassCard
                  key={tier.key}
                  className={`p-5 ${currentTier.key === tier.key ? "border-arcane-gold/50" : ""}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className={`w-12 h-12 rounded-xl ${tier.bg} ${tier.color} flex items-center justify-center`}>
                        <Icon aria-hidden="true" size={20} />
                      </div>
                      <div>
                        <h3 className={`font-bold ${tier.color}`}>{tier.name}</h3>
                        <p className="text-text-muted text-xs">{tier.min.toLocaleString()}+ points required</p>
                      </div>
                    </div>
                    {i <= currentTierIndex ? (
                      <HiOutlineCheck className="w-6 h-6 text-success" />
                    ) : (
                      <HiOutlineLockClosed className="w-5 h-5 text-text-muted" />
                    )}
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )}
      </motion.div>
    </>
  );
}
