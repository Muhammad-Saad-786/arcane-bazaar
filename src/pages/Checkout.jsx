import { useT } from "../stores/useLanguageStore";
import { listingFields } from "../lib/listingFields";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  BadgeCheck,
  Clock,
  CreditCard,
  LockKeyhole,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { available, deliveryLabel } from "../lib/catalog";
import {
  clearCheckoutKey,
  getOrCreateCheckoutKey,
  getPaymentConfig,
  placeSandboxWalletOrder,
  startCardCheckout,
  triggerOrderEmail,
} from "../lib/payments";
import useAuthStore from "../stores/useAuthStore";
import useWalletStore from "../stores/useWalletStore";
import useOrderStore from "../stores/useOrderStore";
import useCurrencyStore from "../stores/useCurrencyStore";
import ListingImage from "../components/listings/ListingImage";
import Button from "../components/ui/Button";
import SEO from "../components/ui/SEO";

export default function Checkout() {
  const t = useT();
  const { listingId } = useParams();
  const [params] = useSearchParams();
  const packageIndex = Number(params.get("package") || 0);
  const { user } = useAuthStore();
  const {
    wallet,
    fetchWallet,
    error: walletError,
    loading: loadingWallet,
  } = useWalletStore();
  const { createOrder, submitting } = useOrderStore();
  const { formatPrice, selectedCurrency } = useCurrencyStore();
  const navigate = useNavigate();
  const [listing, setListing] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [failure, setFailure] = useState("");
  const [retry, setRetry] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState("wallet");
  const [paymentConfig, setPaymentConfig] = useState({
    cardEnabled: false,
    walletEnabled: true,
    mode: "sandbox",
    threeDSPolicy: "automatic",
  });
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [cardSubmitting, setCardSubmitting] = useState(false);
  const checkoutScope = `${listingId}:${packageIndex}`;
  const [keyRevision, setKeyRevision] = useState(0);
  const key = useMemo(
    () => getOrCreateCheckoutKey(checkoutScope),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [checkoutScope, keyRevision],
  );

  useEffect(() => {
    let active = true;
    getPaymentConfig().then((cfg) => {
      if (!active) return;
      setPaymentConfig(cfg);
      if (cfg.cardEnabled) {
        setPaymentMethod((prev) => (prev === "wallet" ? "card" : prev));
      }
      setLoadingConfig(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const { data, error } = await supabase
        .from("listings")
        .select(
          `${listingFields},game:games(name,icon),category:listing_categories(name,type),images:listing_images(url,is_cover,sort_order),seller:profiles!seller_id(username,verified_seller,rating,total_sales)`,
        )
        .eq("id", listingId)
        .abortSignal(controller.signal)
        .maybeSingle();
      if (controller.signal.aborted) return;
      if (error || !data) {
        setFailure(error ? "Couldn't load this offer." : "Offer unavailable.");
        return;
      }
      setListing(data);
      const result = await supabase
        .from("reviews")
        .select("id,rating,comment")
        .eq("seller_id", data.seller_id)
        .order("created_at", { ascending: false })
        .limit(3)
        .abortSignal(controller.signal);
      if (!controller.signal.aborted) setReviews(result.data || []);
    }
    fetchWallet();
    load();
    return () => controller.abort();
  }, [listingId, fetchWallet, retry]);

  const back = "/listing/" + listingId;
  const hasPackages =
    ["topup", "currency"].includes(listing?.category?.type) &&
    listing.amount_options?.length > 0;
  const option = hasPackages ? listing.amount_options[packageIndex] : null;
  const amount = Number(option ? option.price : listing?.price);
  const valid =
    available(listing) &&
    listing.seller_id !== user.id &&
    (!hasPackages || option) &&
    Number.isFinite(amount) &&
    amount > 0;
  const isSandbox = paymentConfig.cardEnabled && paymentConfig.mode === "sandbox";
  const balance =
    wallet?.user_id === user.id
      ? Number(isSandbox ? (wallet.sandbox_balance ?? 0) : wallet.balance)
      : null;
  const funded = balance !== null && balance >= amount;
  const usd = (value) => formatPrice(value, "USD") + " USD";
  const isCard = paymentMethod === "card";
  const isBusy = submitting || cardSubmitting;
  const canPay =
    !isBusy &&
    agreed &&
    valid &&
    (isCard ? paymentConfig.cardEnabled && !loadingConfig : funded && !loadingWallet);

  async function purchase() {
    if (!canPay) return;
    setFailure("");

    if (isCard) {
      setCardSubmitting(true);
      try {
        const result = await startCardCheckout({
          listingId,
          packageIndex: option ? packageIndex : null,
          packageLabel: option ? String(option.amount) : null,
          expectedPrice: amount,
          checkoutKey: key,
        });
        if (result?.alreadyOrdered) {
          clearCheckoutKey(checkoutScope);
          navigate("/dashboard/orders", { replace: true });
          return;
        }
        if (result?.url) {
          window.location.assign(result.url);
          return;
        }
        throw new Error("Could not open secure Stripe checkout.");
      } catch (err) {
        if (err?.code === "SESSION_EXPIRED" || err?.status === 409) {
          clearCheckoutKey(checkoutScope);
          setKeyRevision((n) => n + 1);
        }
        setFailure(err?.message || "Card checkout could not be started.");
        setCardSubmitting(false);
      }
      return;
    }

    if (isSandbox) {
      setCardSubmitting(true);
      try {
        const res = await placeSandboxWalletOrder({
          listingId,
          packageIndex: option ? packageIndex : null,
          packageLabel: option ? String(option.amount) : null,
          expectedPrice: amount,
          checkoutKey: key,
        });
        clearCheckoutKey(checkoutScope);
        fetchWallet();
        if (res?.orderId) void triggerOrderEmail(res.orderId, "order_placed");
        navigate("/dashboard/orders", { replace: true });
      } catch (err) {
        setFailure(err?.message || "Sandbox wallet checkout failed.");
        setCardSubmitting(false);
      }
      return;
    }

    const result = await createOrder({
      p_listing: listingId,
      p_package: option ? packageIndex : null,
      p_label: option ? String(option.amount) : null,
      p_price: amount,
      p_key: key,
    });
    if (result.success) {
      clearCheckoutKey(checkoutScope);
      fetchWallet();
      navigate("/dashboard/orders", { replace: true });
    } else setFailure(result.message);
  }

  return (
    <section className="section-container min-h-[70vh] py-7">
      <SEO title="Checkout" />
      <Link
        to={back}
        className="inline-flex items-center gap-2 text-text-secondary text-sm hover:text-white"
      >
        <ArrowLeft size={16} /> Back to listing
      </Link>
      <h1 className="font-display font-extrabold text-3xl my-6">{t("Checkout")}</h1>
      {failure && (
        <div role="alert" className="my-5 bg-amber-400/10 text-amber-200 p-4 rounded-xl">
          {failure}{" "}
          {listing ? (
            <Link className="underline" to="/dashboard/orders">
              Check orders
            </Link>
          ) : (
            <button
              className="underline"
              onClick={() => {
                setFailure("");
                setRetry((n) => n + 1);
              }}
            >
              Retry
            </button>
          )}
        </div>
      )}
      {!listing ? (
        !failure && (
          <div
            role="status"
            aria-label="Loading checkout"
            className="grid md:grid-cols-3 gap-5 animate-pulse"
          >
            <div className="md:col-span-2 rounded-2xl h-64 bg-arcane-surface" />
            <div className="rounded-2xl h-80 bg-arcane-surface" />
          </div>
        )
      ) : !valid ? (
        <p role="alert">
          This offer or package is unavailable.{" "}
          <Link to={back} className="underline">
            Check the listing
          </Link>
        </p>
      ) : (
        <div className="grid lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-2 space-y-5 min-w-0">
            <div className="glass-card p-5 sm:p-6">
              <div className="flex gap-4">
                <div className="grid place-items-center shrink-0 w-20 h-20 sm:w-32 sm:h-28 rounded-xl bg-arcane-dark overflow-hidden">
                  <ListingImage listing={listing} loading="eager" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-amber-300">
                    {listing.game?.name} / {listing.category?.name}
                  </p>
                  <h2 className="font-bold sm:text-xl my-2 break-words">{listing.title}</h2>
                  {option && (
                    <p className="mb-2 text-sm">
                      {option.amount} {option.bonus}
                    </p>
                  )}
                  <p className="flex flex-wrap items-center gap-2 text-sm text-text-secondary">
                    <Clock size={15} />
                    {deliveryLabel(listing)} {listing.delivery_method?.replaceAll("_", " ")}
                  </p>
                </div>
              </div>
              <div className="border-t border-white/10 mt-5 pt-5 text-sm">
                <div className="flex gap-2 items-center font-semibold">
                  {listing.seller?.username ? (
                    <Link to={"/seller/" + listing.seller.username}>
                      {listing.seller.username}
                    </Link>
                  ) : (
                    "Seller"
                  )}
                  {listing.seller?.verified_seller && (
                    <BadgeCheck
                      size={18}
                      className="text-blue-400"
                      aria-label="Verified seller"
                    />
                  )}
                </div>
                <p className="mt-1 text-text-secondary">
                  {Number(listing.seller?.rating) > 0
                    ? Number(listing.seller.rating).toFixed(1) + " / 5"
                    : "No ratings yet"}{" "}
                  · {listing.seller?.total_sales ?? 0} sales
                </p>
                {reviews.map((review) => (
                  <div key={review.id} className="mt-3 flex gap-3 text-sm">
                    <span className="text-amber-300 shrink-0">{review.rating}/5</span>
                    <span className="text-text-secondary break-words min-w-0">
                      {review.comment}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="glass-card p-5 text-sm space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-bold flex gap-2 items-center text-lg">
                  <LockKeyhole size={18} /> Payment Method
                </h2>
                {paymentConfig.cardEnabled && paymentConfig.mode === "sandbox" && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/30">
                    Sandbox Mode
                  </span>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3" role="radiogroup" aria-label="Payment method">
                <button
                  type="button"
                  role="radio"
                  aria-checked={isCard}
                  disabled={!paymentConfig.cardEnabled && !loadingConfig}
                  onClick={() => setPaymentMethod("card")}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    isCard
                      ? "border-amber-400 bg-amber-400/10 text-white"
                      : "border-white/10 bg-black/20 text-text-secondary hover:border-white/25"
                  } ${!paymentConfig.cardEnabled && !loadingConfig ? "opacity-50 cursor-not-allowed" : ""}`}
                >
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <CreditCard size={18} className="text-amber-300" />
                    Credit / Debit Card
                  </div>
                  <p className="mt-1.5 text-xs text-text-secondary">
                    {loadingConfig
                      ? "Checking card checkout..."
                      : paymentConfig.cardEnabled
                        ? "Pay directly without depositing first · 3D Secure"
                        : "Card checkout is currently unavailable"}
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={!isCard}
                  onClick={() => setPaymentMethod("wallet")}
                  className={`p-4 rounded-xl border text-left transition-all ${
                    !isCard
                      ? "border-amber-400 bg-amber-400/10 text-white"
                      : "border-white/10 bg-black/20 text-text-secondary hover:border-white/25"
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <Wallet size={18} className="text-amber-300" />
                    Arcane Wallet
                  </div>
                  <p className="mt-1.5 text-xs text-text-secondary">
                    Balance:{" "}
                    {loadingWallet
                      ? "Loading..."
                      : balance === null
                        ? "Unavailable"
                        : usd(balance)}
                  </p>
                </button>
              </div>

              {isCard ? (
                <div className="flex items-start gap-2.5 text-xs text-text-secondary pt-1">
                  <ShieldCheck size={16} className="text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    Processed securely via Stripe Checkout with 3D Secure authentication.
                    Funds are held in TradeShield escrow until you confirm delivery.
                  </p>
                </div>
              ) : (
                !loadingWallet &&
                (walletError || balance === null ? (
                  <button className="text-amber-300 underline" onClick={fetchWallet}>
                    Retry wallet
                  </button>
                ) : (
                  !funded && (
                    <p className="text-amber-300">
                      You need another {usd(amount - balance)} in your{" "}
                      {isSandbox ? "sandbox " : ""}wallet.{" "}
                      <Link className="underline" to="/dashboard/wallet">
                        Deposit funds
                      </Link>{" "}
                      or select Credit / Debit Card above to pay directly.
                    </p>
                  )
                ))
              )}
            </div>
          </div>
          <aside className="glass-card p-5 lg:sticky lg:top-32">
            <h2 className="text-lg font-semibold">{t("Order summary")}</h2>
            <div className="border-y border-white/10 my-4 py-4">
              <div className="flex justify-between items-center gap-2 flex-wrap">
                <span>{t("Total")}</span>
                <strong className="text-2xl text-amber-300">{usd(amount)}</strong>
              </div>
              {selectedCurrency !== "USD" && (
                <p className="text-right text-xs text-text-secondary mt-1">
                  About {formatPrice(amount)} {selectedCurrency}
                </p>
              )}
            </div>
            <p className="text-sm text-text-secondary">
              {isCard
                ? "Your card payment is verified by Stripe and held in TradeShield escrow. Confirm delivery only after checking your purchase."
                : "Your wallet is debited when you order. Confirm delivery only after checking your purchase. You can cancel before the seller accepts."}
            </p>
            <label className="flex items-start gap-3 text-sm py-5">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="size-5 shrink-0 accent-amber-400"
              />
              I agree to pay the total shown in USD.
            </label>
            <Button
              variant="gold"
              className="w-full"
              disabled={!canPay}
              onClick={purchase}
            >
              <LockKeyhole size={17} />
              {cardSubmitting
                ? "Opening Stripe Checkout..."
                : submitting
                  ? "Placing order..."
                  : isCard
                    ? "Pay by Card · " + usd(amount)
                    : "Pay " + usd(amount)}
            </Button>
          </aside>
        </div>
      )}
    </section>
  );
}
