import { useT } from "../../stores/useLanguageStore";
import { useEffect } from "react";
import { motion } from "framer-motion";
import {
  HiOutlineCreditCard,
  HiOutlineArrowDown,
  HiOutlineArrowUp,
  HiOutlineRefresh,
} from "react-icons/hi";
import useWalletStore from "../../stores/useWalletStore";
import GlassCard from "../../components/ui/GlassCard";
import Spinner from "../../components/ui/Spinner";
import Button from "../../components/ui/Button";
import SEO from "../../components/ui/SEO";
export default function Wallet() {
  const t = useT();
  const { error, transactions, loading, fetchWallet, fetchTransactions, formatBalance } =
    useWalletStore();

  useEffect(() => {
    fetchWallet().then(fetchTransactions);
  }, [fetchWallet, fetchTransactions]);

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
          <p className="text-text-muted text-sm">Available Balance</p>
          <p className="text-4xl sm:text-5xl font-extrabold text-arcane-gold mt-2">
            {formatBalance()}
          </p>
          <div className="flex gap-3 mt-6 justify-center">
            <Button disabled title="Deposits are unavailable" variant="primary" size="md">
              Deposit
            </Button>
            <Button disabled title="Withdrawals are unavailable" variant="ghost" size="md">
              Withdraw
            </Button>
          </div>
          <p className="mt-3 text-xs text-text-muted">
            Wallet deposits and withdrawals are currently unavailable.
          </p>
        </GlassCard>

        <GlassCard className="p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-white">{t("Transactions")}</h2>
            <button
              onClick={fetchTransactions}
              className="text-text-muted hover:text-white"
            >
              <HiOutlineRefresh className="w-5 h-5" />
            </button>
          </div>
          {transactions.length === 0 ? (
            <p className="text-text-muted text-center py-8">No transactions yet</p>
          ) : (
            <div className="space-y-2">
              {transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between p-3 rounded-xl hover:bg-arcane-surface transition-all"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center ${["sale", "refund", "deposit", "earning"].includes(tx.type) ? "bg-success/10" : "bg-danger/10"}`}
                    >
                      {["sale", "refund", "deposit", "earning"].includes(tx.type) ? (
                        <HiOutlineArrowDown className="w-5 h-5 text-success" />
                      ) : (
                        <HiOutlineArrowUp className="w-5 h-5 text-danger" />
                      )}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-white capitalize">{tx.type}</p>
                      <p className="text-xs text-text-muted">
                        {new Date(tx.created_at).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-sm font-bold ${["sale", "refund", "deposit", "earning"].includes(tx.type) ? "text-success" : "text-danger"}`}
                  >
                    {["sale", "refund", "deposit", "earning"].includes(tx.type) ? "+" : "-"}
                    ${Math.abs(Number(tx.amount)).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </motion.div>
    </>
  );
}
