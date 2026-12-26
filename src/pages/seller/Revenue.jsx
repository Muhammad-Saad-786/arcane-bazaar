import { useT } from "../../stores/useLanguageStore";
import {
  Wallet as LWallet,
  Landmark as LLandmark,
  Bitcoin as LBitcoin,
  CreditCard as LCreditCard,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  HiOutlineCurrencyDollar,
  HiOutlineArrowDown,
  HiOutlineArrowUp,
  HiOutlineCreditCard,
  HiOutlineX,
} from "react-icons/hi";
import useWalletStore from "../../stores/useWalletStore";
import useSellerStore from "../../stores/useSellerStore";
import {
  getConnectStatus,
  getPaymentConfig,
  openConnectDashboard,
  startConnectOnboarding,
  withdrawViaStripeConnect,
} from "../../lib/payments";
import GlassCard from "../../components/ui/GlassCard";
import Button from "../../components/ui/Button";
import toast from "react-hot-toast";

const manualWithdrawalMethods = [
  { id: "paypal", label: "PayPal", icon: LWallet },
  { id: "bank", label: "Bank Transfer", icon: LLandmark },
  { id: "crypto", label: "Crypto (USDT)", icon: LBitcoin },
  { id: "skrill", label: "Skrill", icon: LCreditCard },
];

export default function Revenue() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const {
    stats,
    fetchStats,
    transactions,
    fetchTransactions,
    requestWithdrawal,
    getSellerLevel,
  } = useSellerStore();
  const { wallet, fetchWallet } = useWalletStore();
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawMethod, setWithdrawMethod] = useState("stripe_connect");
  const [withdrawing, setWithdrawing] = useState(false);

  const [paymentConfig, setPaymentConfig] = useState({ cardEnabled: false, mode: "sandbox" });
  const [connectStatus, setConnectStatus] = useState(null);
  const [loadingConnect, setLoadingConnect] = useState(true);
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectRevision, setConnectRevision] = useState(0);

  const refreshConnect = useCallback(() => {
    setConnectRevision((n) => n + 1);
  }, []);

  useEffect(() => {
    fetchStats();
    fetchTransactions();
    fetchWallet();
  }, [fetchStats, fetchTransactions, fetchWallet]);

  useEffect(() => {
    let active = true;
    async function loadConnect() {
      try {
        const cfg = await getPaymentConfig();
        if (!active) return;
        setPaymentConfig(cfg);
        if (cfg.cardEnabled) {
          const status = await getConnectStatus();
          if (!active) return;
          setConnectStatus(status);
          setWithdrawMethod((prev) =>
            status?.payoutsEnabled
              ? "stripe_connect"
              : prev === "stripe_connect"
                ? "paypal"
                : prev,
          );
        } else {
          setConnectStatus(null);
          setWithdrawMethod((prev) => (prev === "stripe_connect" ? "paypal" : prev));
        }
      } catch {
        if (active) setConnectStatus(null);
      } finally {
        if (active) setLoadingConnect(false);
      }
    }
    loadConnect();
    return () => {
      active = false;
    };
  }, [connectRevision]);

  useEffect(() => {
    const connectParam = params.get("connect");
    if (connectParam === "return") {
      toast.success("Stripe Connect status refreshed.");
      setParams({}, { replace: true });
    } else if (connectParam === "refresh") {
      toast("Onboarding link expired. Click below to continue setup.");
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const isSandbox = paymentConfig.cardEnabled && paymentConfig.mode === "sandbox";
  const activeBalance = wallet
    ? Number(isSandbox ? (wallet.sandbox_balance ?? 0) : (wallet.balance ?? 0))
    : null;
  const sellerLevel = getSellerLevel();

  const handleStartOnboarding = async () => {
    setConnectBusy(true);
    try {
      const res = await startConnectOnboarding();
      if (res?.url) {
        window.location.assign(res.url);
        return;
      }
      throw new Error("Unable to generate Stripe onboarding link.");
    } catch (err) {
      toast.error(err?.message || "Could not start Stripe Connect onboarding.");
      setConnectBusy(false);
    }
  };

  const handleOpenDashboard = async () => {
    setConnectBusy(true);
    try {
      const res = await openConnectDashboard();
      if (res?.url) {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      toast.error(err?.message || "Could not open Stripe payout dashboard.");
    } finally {
      setConnectBusy(false);
    }
  };

  const handleWithdraw = async () => {
    const amount = Math.round(parseFloat(withdrawAmount) * 100) / 100;
    if (!amount || amount <= 0) {
      toast.error("Enter a valid amount");
      return;
    }
    if (amount < 10) {
      toast.error("Minimum withdrawal is $10");
      return;
    }
    if (activeBalance === null || amount > activeBalance) {
      toast.error("Insufficient balance");
      return;
    }

    setWithdrawing(true);
    if (withdrawMethod === "stripe_connect") {
      try {
        await withdrawViaStripeConnect(amount);
        toast.success(`$${amount.toFixed(2)} USD transferred via Stripe Connect!`);
        setShowWithdraw(false);
        setWithdrawAmount("");
        await Promise.all([fetchWallet(), fetchTransactions(), fetchStats(), refreshConnect()]);
      } catch (err) {
        toast.error(err?.message || "Stripe payout failed.");
      } finally {
        setWithdrawing(false);
      }
      return;
    }

    const result = await requestWithdrawal(amount, withdrawMethod);
    setWithdrawing(false);

    if (result.success) {
      setShowWithdraw(false);
      setWithdrawAmount("");
    }
  };

  const withdrawalOptions = [
    ...(connectStatus?.payoutsEnabled
      ? [{ id: "stripe_connect", label: "Stripe Connect", icon: LCreditCard }]
      : []),
    ...manualWithdrawalMethods,
  ];

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-display font-extrabold text-white">{t("Revenue")}</h1>
          <p className="text-text-muted text-sm mt-1">
            Track your earnings, {sellerLevel.name} tier ({sellerLevel.fee} platform fee), and
            payouts
          </p>
        </div>
        {isSandbox && (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/30">
            Stripe Sandbox Mode
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          {
            label: "Released revenue",
            value:
              stats.totalRevenue == null
                ? "Unavailable"
                : "$" + stats.totalRevenue.toFixed(2),
            icon: HiOutlineCurrencyDollar,
            color: "text-arcane-gold",
            bg: "bg-arcane-gold/10",
          },
          {
            label: "Completed Orders",
            value: stats.completedOrders,
            icon: HiOutlineArrowUp,
            color: "text-green-400",
            bg: "bg-green-500/10",
          },
          {
            label: "Pending Orders",
            value: stats.pendingOrders,
            icon: HiOutlineArrowDown,
            color: "text-amber-400",
            bg: "bg-amber-500/10",
          },
        ].map((stat, i) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.1 }}
          >
            <GlassCard className="p-5 border-t-2 border-t-arcane-gold/30">
              <div
                className={`w-10 h-10 rounded-xl ${stat.bg} flex items-center justify-center mb-3`}
              >
                <stat.icon className={`w-5 h-5 ${stat.color}`} />
              </div>
              <div className="text-2xl font-extrabold text-white">{stat.value}</div>
              <div className="text-text-muted text-sm mt-1">{stat.label}</div>
            </GlassCard>
          </motion.div>
        ))}
      </div>

      {paymentConfig.cardEnabled && (
        <GlassCard className="p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-white">
                  Stripe Connect Payouts
                </h2>
                {connectStatus?.payoutsEnabled ? (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full">
                    <ShieldCheck size={13} /> Verified & Ready
                  </span>
                ) : connectStatus?.connected ? (
                  <span className="inline-flex items-center gap-1 text-xs text-amber-300 bg-amber-400/10 border border-amber-400/20 px-2 py-0.5 rounded-full">
                    <AlertCircle size={13} /> Onboarding Incomplete
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-text-muted">
                {loadingConnect
                  ? "Checking Stripe Connect status..."
                  : connectStatus?.payoutsEnabled
                    ? `Connected for ${isSandbox ? "Sandbox" : "Live"} payouts. Platform fee (${sellerLevel.fee}) is automatically deducted upon escrow release.`
                    : "Connect your Stripe Express payout account to receive automated seller withdrawals."}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {connectStatus?.payoutsEnabled ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={connectBusy}
                  onClick={handleOpenDashboard}
                >
                  <ExternalLink size={14} /> Stripe Dashboard
                </Button>
              ) : (
                <Button
                  variant="gold"
                  size="sm"
                  disabled={connectBusy || loadingConnect}
                  onClick={handleStartOnboarding}
                >
                  {connectBusy
                    ? "Opening Stripe..."
                    : connectStatus?.connected
                      ? "Complete Onboarding"
                      : "Set up Stripe Payouts"}
                </Button>
              )}
            </div>
          </div>

          {connectStatus?.payouts?.length > 0 && (
            <div className="mt-4 pt-4 border-t border-white/10 space-y-2">
              <p className="text-xs font-semibold text-text-secondary uppercase tracking-wide">
                Recent Stripe Payouts
              </p>
              {connectStatus.payouts.slice(0, 5).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-white/5"
                >
                  <div>
                    <span className="text-white font-medium">
                      Payout #{String(p.id).slice(0, 8)}
                    </span>
                    <span className="text-text-muted ml-2">
                      {new Date(p.requested_at).toLocaleDateString()}
                    </span>
                    {p.stripe_transfer_id && (
                      <span className="text-text-muted ml-2 font-mono">
                        {p.stripe_transfer_id.slice(0, 14)}…
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`capitalize px-2 py-0.5 rounded-md ${
                        p.status === "paid"
                          ? "bg-emerald-500/15 text-emerald-400"
                          : p.status === "failed" || p.status === "reversed"
                            ? "bg-red-500/15 text-red-400"
                            : "bg-amber-400/15 text-amber-300"
                      }`}
                    >
                      {p.status}
                    </span>
                    <strong className="text-white">
                      ${Number(p.amount_usd).toFixed(2)}
                    </strong>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      <GlassCard className="p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-white">Transaction History</h2>
          <Button
            disabled={!wallet}
            onClick={() => setShowWithdraw(true)}
            variant="gold"
            size="sm"
          >
            <HiOutlineCreditCard className="w-4 h-4" /> Withdraw
          </Button>
        </div>
        {transactions.length === 0 ? (
          <p className="text-text-muted text-sm text-center py-8">No transactions yet</p>
        ) : (
          <div className="space-y-2">
            {transactions.map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between p-3 rounded-xl hover:bg-[#1E1D24] transition-all"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center ${tx.type === "sale" ? "bg-green-500/10" : tx.type === "withdrawal" ? "bg-amber-500/10" : "bg-red-500/10"}`}
                  >
                    {tx.type === "sale" ? (
                      <HiOutlineArrowDown className="w-5 h-5 text-green-400" />
                    ) : (
                      <HiOutlineArrowUp className="w-5 h-5 text-red-400" />
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-white text-sm font-medium capitalize">{tx.type}</p>
                      {tx.payment_mode === "sandbox" && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300">
                          Sandbox
                        </span>
                      )}
                    </div>
                    <p className="text-text-muted text-xs">
                      {tx.description || "Transaction"} •{" "}
                      {new Date(tx.created_at).toLocaleDateString()}
                    </p>
                    {tx.status === "pending" && (
                      <span className="text-xs text-amber-400">Pending approval</span>
                    )}
                  </div>
                </div>
                <span
                  className={`text-sm font-bold ${tx.type === "sale" ? "text-green-400" : "text-red-400"}`}
                >
                  {tx.type === "sale" ? "+" : "-"}${Math.abs(tx.amount)?.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* ============ WITHDRAWAL MODAL ============ */}
      <AnimatePresence>
        {showWithdraw && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-card w-full max-w-md p-6"
            >
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-white font-semibold text-lg">
                  {withdrawMethod === "stripe_connect"
                    ? "Withdraw via Stripe Connect"
                    : "Request withdrawal"}
                </h3>
                <button
                  onClick={() => setShowWithdraw(false)}
                  className="p-2 text-text-muted hover:text-white"
                >
                  <HiOutlineX className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 bg-arcane-gold/10 rounded-xl mb-4 text-center">
                <p className="text-text-muted text-sm">
                  {isSandbox ? "Sandbox Available Balance" : "Available Balance"}
                </p>
                <p className="text-2xl font-extrabold text-arcane-gold">
                  {activeBalance !== null ? "$" + activeBalance.toFixed(2) : "Unavailable"}
                </p>
              </div>

              <p className="text-xs text-text-secondary mb-4">
                {withdrawMethod === "stripe_connect"
                  ? "Funds are transferred directly to your verified Stripe Connect account."
                  : "Manual requests are reviewed by staff. Submitting a manual request does not move funds."}
              </p>
              <label className="block text-sm text-text-secondary mb-2">
                Amount (USD) *
              </label>
              <div className="relative mb-4">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted">
                  $
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="10"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder="Minimum $10"
                  className="w-full bg-[#1E1D24] border border-[#2A2932] rounded-xl py-3 pl-10 pr-4 text-white outline-none focus:border-arcane-gold/50 transition-all"
                />
              </div>

              <label className="block text-sm text-text-secondary mb-2">
                Withdrawal Method
              </label>
              <div className="grid grid-cols-2 gap-2 mb-4">
                {withdrawalOptions.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setWithdrawMethod(m.id)}
                    className={`p-3 rounded-xl text-sm border transition-all flex items-center gap-2 ${
                      withdrawMethod === m.id
                        ? "border-arcane-gold bg-arcane-gold/10 text-arcane-gold"
                        : "border-[#2A2932] text-text-muted hover:border-white/10"
                    }`}
                  >
                    <span>
                      <m.icon aria-hidden="true" size={18} className="inline-block" />
                    </span>{" "}
                    {m.label}
                  </button>
                ))}
              </div>

              <p className="text-text-muted text-xs mb-4">
                Only one withdrawal request may be pending or processing at a time.
              </p>

              <div className="flex gap-2">
                <Button
                  onClick={handleWithdraw}
                  variant="gold"
                  className="flex-1 justify-center"
                  disabled={withdrawing}
                >
                  {withdrawing
                    ? "Processing..."
                    : withdrawMethod === "stripe_connect"
                      ? "Transfer Now"
                      : "Request Withdrawal"}
                </Button>
                <Button
                  onClick={() => setShowWithdraw(false)}
                  variant="ghost"
                  className="flex-1 justify-center"
                >
                  Cancel
                </Button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
