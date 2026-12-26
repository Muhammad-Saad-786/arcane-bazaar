import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  ShieldCheck,
  Clock,
  AlertTriangle,
  ArrowRight,
  LockKeyhole,
} from "lucide-react";
import { clearCheckoutKey, getCheckoutSessionStatus } from "../../lib/payments";
import useWalletStore from "../../stores/useWalletStore";
import Button from "../../components/ui/Button";
import Spinner from "../../components/ui/Spinner";
import SEO from "../../components/ui/SEO";

const MAX_POLLS = 6;
const POLL_INTERVAL_MS = 1500;

export default function PaymentSuccess() {
  const [params] = useSearchParams();
  const sessionId = params.get("session_id") || "";
  const { fetchWallet, fetchTransactions } = useWalletStore();
  const [statusData, setStatusData] = useState(null);
  const [error, setError] = useState(() =>
    sessionId ? "" : "Missing payment session reference.",
  );
  const [loading, setLoading] = useState(() => Boolean(sessionId));

  useEffect(() => {
    let active = true;
    let timer = null;

    if (!sessionId) {
      return () => {};
    }

    clearCheckoutKey();

    async function poll(attempt) {
      try {
        const result = await getCheckoutSessionStatus(sessionId);
        if (!active) return;
        setStatusData(result);
        setError("");

        const isPending = ["created", "pending", "requires_action"].includes(result.status);
        if (isPending && attempt < MAX_POLLS) {
          timer = setTimeout(() => poll(attempt + 1), POLL_INTERVAL_MS);
          return;
        }

        setLoading(false);
        fetchWallet().then(fetchTransactions);
      } catch (err) {
        if (!active) return;
        setError(err?.message || "Unable to verify payment status.");
        setLoading(false);
      }
    }

    poll(0);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, fetchWallet, fetchTransactions]);

  const isDeposit = statusData?.kind === "deposit";
  const isRefunded = statusData?.status === "refunded";
  const isFailed = ["failed", "expired", "cancelled"].includes(statusData?.status);
  const isSucceeded = statusData?.status === "succeeded";

  return (
    <section className="section-container min-h-[70vh] py-12 flex items-center justify-center">
      <SEO title="Payment Verification" />
      <div className="glass-card p-6 sm:p-8 w-full max-w-lg text-center space-y-5">
        {loading ? (
          <div className="py-8 space-y-4">
            <div className="flex justify-center">
              <Spinner size="lg" />
            </div>
            <h1 className="font-display font-bold text-2xl text-white">
              Verifying Payment
            </h1>
            <p className="text-sm text-text-secondary">
              Confirming your verified Stripe transaction and securing TradeShield escrow...
            </p>
          </div>
        ) : error ? (
          <>
            <div className="w-14 h-14 rounded-2xl bg-amber-500/10 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7 text-amber-400" />
            </div>
            <h1 className="font-display font-bold text-2xl text-white">
              Verification Delayed
            </h1>
            <p className="text-sm text-text-secondary">{error}</p>
            <p className="text-xs text-text-muted">
              Check your orders or wallet before attempting another payment to avoid
              duplicates.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <Link to="/dashboard/orders" className="flex-1">
                <Button variant="gold" className="w-full justify-center">
                  View My Orders
                </Button>
              </Link>
              <Link to="/dashboard/wallet" className="flex-1">
                <Button variant="ghost" className="w-full justify-center">
                  Check Wallet
                </Button>
              </Link>
            </div>
          </>
        ) : isRefunded || isFailed ? (
          <>
            <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7 text-red-400" />
            </div>
            <h1 className="font-display font-bold text-2xl text-white">
              {isRefunded ? "Payment Automatically Refunded" : "Payment Did Not Complete"}
            </h1>
            <p className="text-sm text-text-secondary">
              {statusData?.failureMessage ||
                "Your payment could not be completed. No funds were captured."}
            </p>
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              {statusData?.listingId ? (
                <Link to={`/listing/${statusData.listingId}`} className="flex-1">
                  <Button variant="gold" className="w-full justify-center">
                    Return to Listing
                  </Button>
                </Link>
              ) : (
                <Link to="/marketplace" className="flex-1">
                  <Button variant="gold" className="w-full justify-center">
                    Browse Marketplace
                  </Button>
                </Link>
              )}
              <Link to="/dashboard/orders" className="flex-1">
                <Button variant="ghost" className="w-full justify-center">
                  My Orders
                </Button>
              </Link>
            </div>
          </>
        ) : (
          <>
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 flex items-center justify-center mx-auto">
              {isSucceeded ? (
                <CheckCircle2 className="w-8 h-8 text-emerald-400" />
              ) : (
                <Clock className="w-8 h-8 text-amber-400" />
              )}
            </div>

            <div>
              {statusData?.mode === "sandbox" && (
                <span className="inline-block mb-2 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/30">
                  Stripe Sandbox Test Mode
                </span>
              )}
              <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-white">
                {isSucceeded
                  ? isDeposit
                    ? "Wallet Deposit Verified"
                    : "Payment Verified & Held in Escrow"
                  : "Payment Confirmation Pending"}
              </h1>
              <p className="text-sm text-text-secondary mt-2">
                {isSucceeded
                  ? isDeposit
                    ? "Your wallet balance has been updated automatically."
                    : "Your card payment is verified and protected by TradeShield escrow until you confirm delivery."
                  : "Stripe is finalizing verification. Your order will appear automatically once confirmed."}
              </p>
            </div>

            <div className="rounded-xl bg-arcane-dark/70 border border-white/10 p-4 text-sm space-y-2 text-left">
              <div className="flex justify-between">
                <span className="text-text-secondary">Amount</span>
                <strong className="text-amber-300">
                  ${Number(statusData?.amountUsd || 0).toFixed(2)} {statusData?.currency || "USD"}
                </strong>
              </div>
              {statusData?.orderId && (
                <div className="flex justify-between">
                  <span className="text-text-secondary">Order ID</span>
                  <span className="font-mono text-white">
                    #{String(statusData.orderId).slice(0, 8)}
                  </span>
                </div>
              )}
              {statusData?.threeDSStatus && (
                <div className="flex justify-between items-center">
                  <span className="text-text-secondary">3D Secure</span>
                  <span className="inline-flex items-center gap-1 text-emerald-400 capitalize">
                    <ShieldCheck size={15} />
                    {String(statusData.threeDSStatus).replaceAll("_", " ")}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-text-secondary">Protection</span>
                <span className="inline-flex items-center gap-1 text-amber-300">
                  <LockKeyhole size={14} />
                  {isDeposit ? "Verified Wallet Ledger" : "TradeShield Escrow"}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <Link to={isDeposit ? "/dashboard/wallet" : "/dashboard/orders"} className="flex-1">
                <Button variant="gold" className="w-full justify-center">
                  {isDeposit ? "Open My Wallet" : "Track My Order"}
                  <ArrowRight size={16} />
                </Button>
              </Link>
              <Link to="/marketplace" className="flex-1">
                <Button variant="ghost" className="w-full justify-center">
                  Marketplace
                </Button>
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
