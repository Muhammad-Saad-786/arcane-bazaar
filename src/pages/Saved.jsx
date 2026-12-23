import { listingFields } from "../lib/listingFields";
import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import useSavedStore from "../stores/useSavedStore";
import ListingCard from "../components/listings/ListingCard";
import SEO from "../components/ui/SEO";

export default function Saved() {
  const { ids, toggle } = useSavedStore();
  const [items, setItems] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const listings = new Map();
      for (let i = 0; i < ids.length; i += 50) {
        const { data, error } = await supabase
          .from("listings")
          .select(
            `${listingFields},game:games(name,icon),category:listing_categories(name,type),seller:profiles!seller_id(username,verified_seller,rating,avatar_url),images:listing_images(url,is_cover,sort_order)`,
          )
          .in("id", ids.slice(i, i + 50))
          .eq("status", "active")
          .eq("approval_status", "approved")
          .abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) return setItems(false);
        for (const listing of data) listings.set(listing.id, listing);
      }
      setItems(listings);
    }
    load();
    return () => controller.abort();
  }, [ids, retry]);
  return (
    <main className="section-container py-10 min-h-[65vh]">
      <SEO title="Saved listings" />
      <h1 className="font-display text-3xl font-bold">Saved listings</h1>
      <p className="mt-2 mb-6 text-sm text-text-secondary">
        Saved in this browser on this device.
      </p>
      {!ids.length ? (
        <p className="mb-6">Use the heart on an offer to save it here.</p>
      ) : items === null ? (
        <p role="status">Loading saved offers...</p>
      ) : !items ? (
        <p role="alert">
          Couldn't load offers.{" "}
          <button className="underline" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </button>
        </p>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 mb-8">
          {ids.map((id) =>
            items.has(id) ? (
              <ListingCard key={id} listing={items.get(id)} />
            ) : (
              <div key={id} className="p-5 rounded-xl bg-arcane-surface text-sm">
                Offer unavailable
                <button className="block mt-4 text-amber-300" onClick={() => toggle(id)}>
                  Remove
                </button>
              </div>
            ),
          )}
        </div>
      )}
      <Link className="text-amber-300 underline" to="/marketplace">
        Browse marketplace
      </Link>
    </main>
  );
}
