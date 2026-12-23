import { Link } from "react-router-dom";
import useNavbarStore from "../../stores/useNavbarStore";
import ListingCard from "../listings/ListingCard";

export default function TrendingSection() {
  const listings = useNavbarStore((state) => state.trendingListings);
  if (!listings.length) return null;
  return (
    <section className="section-container py-8">
      <div className="flex items-center justify-between mb-5">
        <h2 className="text-2xl font-display font-extrabold tracking-tight">
          Trending offers
        </h2>
        <Link
          to="/marketplace?sortBy=popular"
          className="text-sm text-amber-300 hover:underline"
        >
          View all
        </Link>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {listings.map((listing) => (
          <ListingCard key={listing.id} listing={listing} />
        ))}
      </div>
    </section>
  );
}
