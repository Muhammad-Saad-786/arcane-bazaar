import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ShieldAlert } from "lucide-react";
import { clearCheckoutKey, getCheckoutSessionStatus } from "../../lib/payments";
import Button from "../../components/ui/Button";
import SEO from "../../components/ui/SEO";

export default function PaymentFailed() {
  const [params] = useSearchParams();
  const sessionId = params.get("session_id") || "";
  const listingId = params.get("listing_id") || "";
  const fallbackReason = params.get("reason") || "";
  const [details, setDetails] = useState(null);

  useEffect(() => {
    clearCheckoutKey();
    if (!sessionId) return;
    let active = true;
    getCheckoutSessionStatus(sessionId)
      .then((data) => {
        if (active) setDetails(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionId]);

  const targetListing = details?.listingId || listingId;
  const isRefunded = details?.status === "refunded";

  return (
    <section className="section-container min-h-[70vh] py-12 flex items-center justify-center">
      <SEO title="Payment Failed" />
      <div className="glass-card p-6 sm:p-8 w-full max-w-lg text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-red-500/10 flex items-center justify-center mx-auto">
          {isRefunded ? (
            <AlertTriangle className="w-7 h-7 text-amber-400" />
          ) : (
            <ShieldAlert className="w-7 h-7 text-red-400" />
          )}
        </div>

        <div>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-white">
            {isRefunded ? "Payment Refunded" : "Payment Failed"}
          </h1>
          <p className="text-sm text-text-secondary mt-2">
            {details?.failureMessage ||
              fallbackReason ||
              "Your card payment could not be completed. This can happen if 3D Secure verification was cancelled or the card issuer declined the charge."}
          </p>
        </div>

        <p className="text-xs text-text-muted">
          {isRefunded
            ? "An automatic Stripe refund was triggered to protect your payment."
            : "No funds were captured for this attempt. Check your orders before retrying if you are unsure."}
        </p>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          {targetListing ? (
            <Link to={`/checkout/${targetListing}`} className="flex-1">
              <Button variant="gold" className="w-full justify-center">
                <ArrowLeft size={16} /> Try Checkout Again
              </Button>
            </Link>
          ) : (
            <Link to="/dashboard/wallet" className="flex-1">
              <Button variant="gold" className="w-full justify-center">
                Open Wallet
              </Button>
            </Link>
          )}
          <Link to="/dashboard/orders" className="flex-1">
            <Button variant="ghost" className="w-full justify-center">
              Check My Orders
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}
