import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { useT } from "../../stores/useLanguageStore";
import { supabase } from "../../lib/supabase";
import { listingFields } from "../../lib/listingFields";
import ListingCard from "../listings/ListingCard";
import SEO from "../ui/SEO";
export default function OfferFeed({ boosting = false }) {
  const t = useT();
  const [feed, setFeed] = useState(null);
  const [attempt, retry] = useState(0);
  const title = t(boosting ? "Boosting" : "Offers");
  const url = boosting ? "/marketplace?type=boosting" : "/marketplace?sortBy=popular";
  useEffect(() => {
    const ac = new AbortController();
    let query = supabase
      .from("listings")
      .select(
        listingFields +
          ",game:games(name,slug,icon),category:listing_categories!inner(name,type),seller:profiles!seller_id(rating),images:listing_images(url,is_cover,sort_order)",
      )
      .eq("status", "active")
      .eq("approval_status", "approved");
    if (boosting) query = query.eq("category.type", "boosting");
    query
      .order("views", { ascending: false })
      .limit(12)
      .abortSignal(ac.signal)
      .then(({ data, error }) => {
        if (!ac.signal.aborted) setFeed({ data, error });
      });
    return () => ac.abort();
  }, [attempt, boosting]);
  return (
    <section>
      <SEO title={title} />
      <header className="flex items-center justify-between mb-5">
        <h1>{title}</h1>
        <Link className="text-sm text-amber-300 flex gap-2 items-center" to={url}>
          {t("View all")}
          <ArrowUpRight size={15} />
        </Link>
      </header>
      {!feed ? (
        <div role="status" className="h-36 bg-white/5 animate-pulse rounded-xl" />
      ) : feed.error ? (
        <button
          onClick={() => {
            setFeed(null);
            retry((n) => n + 1);
          }}
        >
          {t("Retry")}
        </button>
      ) : !feed.data.length ? (
        <p>{t("No results")}</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
          {feed.data.map((l) => (
            <ListingCard compact key={l.id} listing={l} />
          ))}
        </div>
      )}
    </section>
  );
}
