import { useT } from "../../stores/useLanguageStore";
import { Link } from "react-router-dom";
import useNavbarStore from "../../stores/useNavbarStore";
import ListingCard from "../listings/ListingCard";

export default function TrendingSection() {
  const t = useT();
  const listings = useNavbarStore((state) => state.trendingListings);
  if (!listings.length) return null;
  return (
    <section className="section-container py-8">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-xl font-display font-semibold tracking-tight">
          {t("Trending offers")}
        </h2>
        <Link
          to="/marketplace?sortBy=popular"
          className="text-sm text-amber-300 hover:underline"
        >
          {t("View all")}
        </Link>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-3">
        {listings.map((listing) => (
          <ListingCard compact key={listing.id} listing={listing} />
        ))}
      </div>
    </section>
  );
}
