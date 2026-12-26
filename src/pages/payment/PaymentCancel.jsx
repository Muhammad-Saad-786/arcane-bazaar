import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { XCircle, ArrowLeft } from "lucide-react";
import { cancelCheckoutSession, clearCheckoutKey } from "../../lib/payments";
import Button from "../../components/ui/Button";
import SEO from "../../components/ui/SEO";

export default function PaymentCancel() {
  const [params] = useSearchParams();
  const sessionId = params.get("session_id") || "";
  const listingId = params.get("listing_id") || "";
  const kind = params.get("kind") || "order";

  useEffect(() => {
    clearCheckoutKey();
    if (sessionId) {
      cancelCheckoutSession(sessionId);
    }
  }, [sessionId]);

  return (
    <section className="section-container min-h-[70vh] py-12 flex items-center justify-center">
      <SEO title="Payment Cancelled" />
      <div className="glass-card p-6 sm:p-8 w-full max-w-lg text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/10 flex items-center justify-center mx-auto">
          <XCircle className="w-7 h-7 text-amber-400" />
        </div>

        <div>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-white">
            Payment Cancelled
          </h1>
          <p className="text-sm text-text-secondary mt-2">
            You cancelled the Stripe checkout before completion. No charge was made to your
            card.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          {kind === "deposit" ? (
            <Link to="/dashboard/wallet" className="flex-1">
              <Button variant="gold" className="w-full justify-center">
                <ArrowLeft size={16} /> Back to Wallet
              </Button>
            </Link>
          ) : listingId ? (
            <Link to={`/checkout/${listingId}`} className="flex-1">
              <Button variant="gold" className="w-full justify-center">
                <ArrowLeft size={16} /> Return to Checkout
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
      </div>
    </section>
  );
}
