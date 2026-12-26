import { useT } from "../../stores/useLanguageStore";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  HiOutlineCreditCard,
  HiOutlineArrowDown,
  HiOutlineArrowUp,
  HiOutlineRefresh,
  HiOutlineX,
  HiOutlineShieldCheck,
} from "react-icons/hi";
import toast from "react-hot-toast";
import useAuthStore from "../../stores/useAuthStore";
import useWalletStore from "../../stores/useWalletStore";
import {
  clearCheckoutKey,
  getOrCreateCheckoutKey,
  getPaymentConfig,
  startWalletDeposit,
} from "../../lib/payments";
import GlassCard from "../../components/ui/GlassCard";
import Spinner from "../../components/ui/Spinner";
import Button from "../../components/ui/Button";
import SEO from "../../components/ui/SEO";

const PRESET_AMOUNTS = [10, 25, 50, 100];
const HISTORY_FILTERS = [
  { key: "all", label: "All" },
  { key: "deposits", label: "Deposits" },
  { key: "withdrawals", label: "Withdrawals" },
  { key: "orders", label: "Orders" },
];

export default function Wallet() {
  const t = useT();
  const navigate = useNavigate();
  const { profile } = useAuthStore();
  const {
    wallet,
    error,
    transactions,
    withdrawals,
    loading,
    fetchWallet,
    fetchTransactions,
    formatBalance,
  } = useWalletStore();

  const [paymentConfig, setPaymentConfig] = useState({
    cardEnabled: false,
    mode: "sandbox",
    depositLimits: { minUsd: 5, maxUsd: 1000 },
  });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [showDeposit, setShowDeposit] = useState(false);
  const [depositAmount, setDepositAmount] = useState("25");
  const [depositing, setDepositing] = useState(false);
  const [historyFilter, setHistoryFilter] = useState("all");
  const [depositKeyRevision, setDepositKeyRevision] = useState(0);

  const depositCheckoutKey = useMemo(
    () => getOrCreateCheckoutKey(`wallet_deposit:${depositAmount}:${depositKeyRevision}`),
    [depositAmount, depositKeyRevision],
  );

  useEffect(() => {
    let active = true;
    fetchWallet().then(fetchTransactions);
    getPaymentConfig().then((cfg) => {
      if (!active) return;
      setPaymentConfig(cfg);
      setConfigLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [fetchWallet, fetchTransactions]);

  const isSandbox = paymentConfig.cardEnabled && paymentConfig.mode === "sandbox";
  const minDeposit = paymentConfig.depositLimits?.minUsd ?? 5;
  const maxDeposit = paymentConfig.depositLimits?.maxUsd ?? 1000;
  const isSeller = profile?.is_seller_verified || profile?.role === "admin";

  const combinedHistory = useMemo(() => {
    const ledgerItems = (transactions || []).map((tx) => ({
      id: `wt-${tx.id}`,
      type: tx.type,
      amount: Number(tx.amount),
      status: tx.status || "completed",
      payment_mode: tx.payment_mode || "live",
      description:
        tx.type === "deposit"
          ? "Stripe wallet deposit"
          : tx.type === "purchase"
            ? "Order payment"
            : tx.type === "sale"
              ? "Order payout released"
              : tx.type === "refund"
                ? "Order refund"
                : tx.type,
      created_at: tx.created_at,
      credit: ["sale", "refund", "deposit", "earning"].includes(tx.type),
    }));

    const withdrawalItems = (withdrawals || []).map((wd) => ({
      id: `wd-${wd.id}`,
      type: "withdrawal",
      amount: Math.abs(Number(wd.amount)),
      status: wd.status || "pending",
      payment_mode: wd.payment_mode || "live",
      description: wd.description || "Seller withdrawal",
      created_at: wd.created_at,
      credit: false,
    }));

    const all = [...ledgerItems, ...withdrawalItems].sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at),
    );

    if (historyFilter === "deposits") return all.filter((i) => i.type === "deposit");
    if (historyFilter === "withdrawals") return all.filter((i) => i.type === "withdrawal");
    if (historyFilter === "orders")
      return all.filter((i) => ["purchase", "sale", "refund"].includes(i.type));
    return all;
  }, [transactions, withdrawals, historyFilter]);

  async function handleStartDeposit(e) {
    e.preventDefault();
    if (depositing) return;
    const numeric = Math.round(Number(depositAmount) * 100) / 100;
    if (!Number.isFinite(numeric) || numeric <= 0) {
      toast.error("Enter a valid USD amount.");
      return;
    }
    if (numeric < minDeposit) {
      toast.error(`Minimum deposit is $${minDeposit.toFixed(2)} USD.`);
      return;
    }
    if (numeric > maxDeposit) {
      toast.error(`Maximum deposit is $${maxDeposit.toFixed(2)} USD.`);
      return;
    }

    setDepositing(true);
    try {
      const result = await startWalletDeposit({
        amountUsd: numeric,
        checkoutKey: depositCheckoutKey,
      });
      if (result?.alreadyDeposited) {
        clearCheckoutKey(`wallet_deposit:${depositAmount}:${depositKeyRevision}`);
        setDepositKeyRevision((n) => n + 1);
        toast.success("Deposit already verified!");
        setShowDeposit(false);
        fetchWallet().then(fetchTransactions);
        return;
      }
      if (result?.url) {
        window.location.assign(result.url);
        return;
      }
      throw new Error("Unable to open secure Stripe deposit checkout.");
    } catch (err) {
      if (err?.status === 409) {
        clearCheckoutKey(`wallet_deposit:${depositAmount}:${depositKeyRevision}`);
        setDepositKeyRevision((n) => n + 1);
      }
      toast.error(err?.message || "Wallet deposit could not be started.");
      setDepositing(false);
    }
  }

  if (error)
    return (
      <p role="alert">
        Wallet unavailable.{" "}
        <button
          className="text-amber-300 underline"
          onClick={() => fetchWallet().then(fetchTransactions)}
        >
          Retry
        </button>
      </p>
    );
  if (loading)
    return (
      <div className="flex justify-center py-20">
        <Spinner size="lg" />
      </div>
    );

  return (
    <>
      <SEO title="My Wallet" />
      <h1 className="text-2xl font-display font-extrabold text-white">{t("Wallet")}</h1>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="space-y-6 max-w-2xl mx-auto"
      >
        <GlassCard className="p-6 sm:p-8 text-center">
          <div className="w-16 h-16 rounded-2xl bg-arcane-gold/10 flex items-center justify-center mx-auto mb-4">
            <HiOutlineCreditCard className="w-8 h-8 text-arcane-gold" />
          </div>
          {isSandbox && (
            <span className="inline-block mb-2 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/30">
              Stripe Sandbox Test Balance
            </span>
          )}
          <p className="text-text-muted text-sm">
            {isSandbox ? "Sandbox Balance" : "Available Balance"}
          </p>
          <p className="text-4xl sm:text-5xl font-extrabold text-arcane-gold mt-2">
            {formatBalance(isSandbox ? "sandbox" : "live")}
          </p>
          {isSandbox && wallet && (
            <p className="text-xs text-text-muted mt-2">
              Production balance (isolated): ${Number(wallet.balance || 0).toFixed(2)} USD
            </p>
          )}
          <div className="flex gap-3 mt-6 justify-center">
            <Button
              disabled={!paymentConfig.cardEnabled && configLoaded}
              onClick={() => setShowDeposit(true)}
              title={
                paymentConfig.cardEnabled
                  ? `Deposit $${minDeposit}–$${maxDeposit} USD`
                  : "Deposits are currently unavailable"
              }
              variant="primary"
              size="md"
            >
              Deposit
            </Button>
            <Button
              disabled={!isSeller}
              onClick={() => navigate("/seller-dashboard/revenue")}
              title={
                isSeller
                  ? "Manage seller payouts and withdrawals"
                  : "Withdrawals are available to verified sellers"
              }
              variant="ghost"
              size="md"
            >
              Withdraw
            </Button>
          </div>
          <p className="mt-3 text-xs text-text-muted">
            {paymentConfig.cardEnabled
              ? `Deposits: $${minDeposit.toFixed(0)} – $${maxDeposit.toFixed(0)} USD via verified Stripe card payment (3D Secure).`
              : "Wallet deposits are currently unavailable."}
          </p>
        </GlassCard>

        <GlassCard className="p-6">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
            <h2 className="text-lg font-semibold text-white">{t("Transactions")}</h2>
            <div className="flex items-center gap-2">
              <div className="flex gap-1">
                {HISTORY_FILTERS.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setHistoryFilter(f.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                      historyFilter === f.key
                        ? "bg-arcane-gold/15 text-arcane-gold"
                        : "text-text-muted hover:text-white"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => fetchWallet().then(fetchTransactions)}
                className="text-text-muted hover:text-white p-1"
                aria-label="Refresh transactions"
              >
                <HiOutlineRefresh className="w-5 h-5" />
              </button>
            </div>
          </div>
          {combinedHistory.length === 0 ? (
            <p className="text-text-muted text-center py-8">No transactions yet</p>
          ) : (
            <div className="space-y-2">
              {combinedHistory.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between p-3 rounded-xl hover:bg-arcane-surface transition-all"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${tx.credit ? "bg-success/10" : "bg-danger/10"}`}
                    >
                      {tx.credit ? (
                        <HiOutlineArrowDown className="w-5 h-5 text-success" />
                      ) : (
                        <HiOutlineArrowUp className="w-5 h-5 text-danger" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-medium text-white capitalize">{tx.type}</p>
                        {tx.payment_mode === "sandbox" && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-300">
                            Sandbox
                          </span>
                        )}
                        {tx.status !== "completed" && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-zinc-300 capitalize">
                            {tx.status}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-text-muted truncate">
                        {tx.description} · {new Date(tx.created_at).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-sm font-bold shrink-0 ${tx.credit ? "text-success" : "text-danger"}`}
                  >
                    {tx.credit ? "+" : "-"}${Math.abs(Number(tx.amount)).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </motion.div>

      <AnimatePresence>
        {showDeposit && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.form
              onSubmit={handleStartDeposit}
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="glass-card w-full max-w-md p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-white font-semibold text-lg">
                  Deposit to Wallet {isSandbox ? "(Sandbox)" : ""}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowDeposit(false)}
                  className="p-2 text-text-muted hover:text-white"
                >
                  <HiOutlineX className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {PRESET_AMOUNTS.filter((amt) => amt >= minDeposit && amt <= maxDeposit).map(
                  (amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setDepositAmount(String(amt))}
                      className={`py-2 rounded-xl text-sm font-semibold border transition-all ${
                        Number(depositAmount) === amt
                          ? "border-arcane-gold bg-arcane-gold/10 text-arcane-gold"
                          : "border-[#2A2932] text-text-secondary hover:border-white/20"
                      }`}
                    >
                      ${amt}
                    </button>
                  ),
                )}
              </div>

              <div>
                <label className="block text-sm text-text-secondary mb-2">
                  Deposit Amount (USD)
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-text-muted">
                    $
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min={minDeposit}
                    max={maxDeposit}
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    placeholder={`${minDeposit} – ${maxDeposit}`}
                    className="w-full bg-[#1E1D24] border border-[#2A2932] rounded-xl py-3 pl-10 pr-4 text-white outline-none focus:border-arcane-gold/50 transition-all"
                    required
                  />
                </div>
                <p className="text-xs text-text-muted mt-1.5">
                  Limits: minimum ${minDeposit.toFixed(2)} · maximum ${maxDeposit.toFixed(2)} USD
                </p>
              </div>

              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-white/5 border border-white/10 text-xs text-text-secondary">
                <HiOutlineShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <p>
                  Balance updates automatically only after Stripe verifies your card payment
                  (with 3D Secure protection).
                  {isSandbox
                    ? " Sandbox deposits credit your isolated sandbox balance only."
                    : ""}
                </p>
              </div>

              <div className="flex gap-2 pt-1">
                <Button
                  type="submit"
                  variant="gold"
                  className="flex-1 justify-center"
                  disabled={depositing}
                >
                  {depositing ? "Opening Stripe..." : `Deposit $${Number(depositAmount || 0).toFixed(2)}`}
                </Button>
                <Button
                  type="button"
                  onClick={() => setShowDeposit(false)}
                  variant="ghost"
                  className="flex-1 justify-center"
                  disabled={depositing}
                >
                  Cancel
                </Button>
              </div>
            </motion.form>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
