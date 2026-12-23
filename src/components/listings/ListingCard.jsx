import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  HiOutlineLightningBolt,
  HiOutlineStar,
  HiOutlineShieldCheck,
  HiOutlineCube,
  HiOutlineArrowNarrowRight,
  HiOutlineClock,
} from "react-icons/hi";
import { deliveryLabel } from "../../lib/catalog";
import ListingImage from "./ListingImage";
import SaveButton from "./SaveButton";
import useCurrencyStore from "../../stores/useCurrencyStore";

export default function ListingCard({ listing, compact = false }) {
  const { formatPrice } = useCurrencyStore();

  const isSold = listing.status === "sold";
  const categoryType = listing.category?.type || "account";

  const rating = Number(listing.seller?.rating);

  const renderPrice = () => {
    if (isSold) return "SOLD";

    if (
      (categoryType === "topup" || categoryType === "currency") &&
      Array.isArray(listing.amount_options) &&
      listing.amount_options.length > 0
    ) {
      const prices = listing.amount_options
        .map((opt) => Number.parseFloat(opt.price))
        .filter((p) => !Number.isNaN(p));

      if (prices.length > 0) {
        const minPrice = Math.min(...prices);
        const maxPrice = Math.max(...prices);
        return minPrice === maxPrice
          ? formatPrice(minPrice)
          : "From " + formatPrice(minPrice);
      }
    }

    return formatPrice(listing.price || 0);
  };

  if (compact)
    return (
      <article className="group relative overflow-hidden rounded-xl border border-white/10 bg-[#19191f] hover:border-amber-300/50 transition-colors">
        <div className="absolute end-1 top-1 z-10">
          <SaveButton listing={listing} />
        </div>
        <Link to={"/listing/" + listing.id} className="block">
          <div className="grid place-items-center aspect-[2/1] overflow-hidden bg-black/20">
            <ListingImage listing={listing} />
          </div>
          <div className="p-3">
            <p className="text-xs text-zinc-400 truncate">
              {listing.game?.name || listing.category?.name}
            </p>
            <h3 className="mt-1 text-sm leading-5 font-medium line-clamp-2 h-10 break-words">
              {listing.title}
            </h3>
            <div className="mt-2 flex items-center justify-between gap-2">
              <strong className="text-sm text-amber-300">{renderPrice()}</strong>
              {rating > 0 && (
                <span className="flex items-center gap-1 text-xs text-zinc-300">
                  <HiOutlineStar />
                  {rating.toFixed(1)}
                </span>
              )}
            </div>
          </div>
        </Link>
      </article>
    );
  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="h-full"
    >
      <article className="relative h-full group">
        <div className="absolute right-2 top-2 z-20">
          <SaveButton listing={listing} />
        </div>
        <div className="h-full flex flex-col justify-between bg-[#18171E] hover:bg-[#1E1D24] border border-[#2A2932] hover:border-arcane-gold/50 rounded-2xl p-3 sm:p-3.5 transition-all duration-300 shadow-md hover:shadow-xl hover:shadow-black/50 relative overflow-hidden">
          <div>
            {/* Thumbnail Box */}
            <div className="aspect-[16/10] rounded-xl bg-[#141319] overflow-hidden mb-3 relative border border-[#2A2932]/60">
              <div className="h-full grid place-items-center">
                <ListingImage listing={listing} />
              </div>
              {/* Status & Delivery Badges */}
              <div className="absolute top-2 left-2 flex flex-col gap-1">
                {isSold && (
                  <span className="px-2 py-0.5 bg-red-500/90 text-white text-[10px] font-bold rounded-md shadow-sm uppercase tracking-wider">
                    SOLD
                  </span>
                )}
                {listing.status === "pending" && (
                  <span className="px-2 py-0.5 bg-amber-500/90 text-white text-[10px] font-bold rounded-md shadow-sm uppercase tracking-wider">
                    PENDING
                  </span>
                )}
                {(listing.instant_delivery || listing.delivery_type === "instant") && (
                  <span className="inline-flex items-center gap-0.5 px-2 py-0.5 bg-emerald-500/90 backdrop-blur-md text-white text-[10px] font-bold rounded-md shadow-sm uppercase tracking-wider">
                    <HiOutlineLightningBolt className="w-3 h-3" /> Instant
                  </span>
                )}
              </div>

              {/* Category Indicator Tag */}
              <div className="absolute bottom-2 left-2 max-w-[90%] truncate">
                <span className="px-2 py-0.5 rounded-md bg-[#141319]/90 backdrop-blur-sm border border-[#2A2932] text-arcane-gold text-[10px] font-semibold capitalize tracking-wide">
                  {listing.category?.name || categoryType}
                </span>
              </div>
            </div>

            {/* Game Info Header */}
            <div className="flex items-center gap-1.5 mb-1 text-[11px] text-text-muted truncate">
              {listing.game?.icon && (
                <img
                  src={listing.game.icon}
                  alt=""
                  className="w-3.5 h-3.5 rounded-sm object-contain shrink-0"
                />
              )}
              <span className="font-medium truncate">{listing.game?.name}</span>
              {listing.server && (
                <>
                  <span>•</span>
                  <span className="truncate text-gray-400">[{listing.server}]</span>
                </>
              )}
            </div>

            {/* Title */}
            <h3 className="text-xs sm:text-sm font-semibold text-white group-hover:text-arcane-gold transition-colors line-clamp-2 leading-snug mb-2">
              <Link
                to={`/listing/${listing.id}`}
                className="after:absolute after:inset-0 after:z-10 focus-visible:after:ring-2 focus-visible:after:ring-amber-400"
              >
                {listing.title}
              </Link>
            </h3>

            {/* Specifications Snippet */}
            <div className="mb-3">
              {categoryType === "account" && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {listing.rank && (
                    <span className="px-1.5 py-0.5 rounded bg-[#141319] border border-[#2A2932] text-[10px] text-gray-300 font-medium">
                      {listing.rank}
                    </span>
                  )}
                  {listing.level && (
                    <span className="px-1.5 py-0.5 rounded bg-[#141319] border border-[#2A2932] text-[10px] text-gray-300">
                      Lv.{listing.level}
                    </span>
                  )}
                  {listing.skin_count > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-[#141319] border border-[#2A2932] text-[10px] text-arcane-gold/90">
                      {listing.skin_count} Skins
                    </span>
                  )}
                </div>
              )}

              {(categoryType === "topup" || categoryType === "currency") && (
                <div className="flex items-center gap-1.5 text-[10px] text-text-muted">
                  <span className="px-1.5 py-0.5 rounded bg-[#141319] border border-[#2A2932] text-gray-300 capitalize">
                    {listing.delivery_method || "Direct Topup"}
                  </span>
                  {listing.region && (
                    <span className="text-gray-400">[{listing.region}]</span>
                  )}
                </div>
              )}

              {categoryType === "boosting" && (
                <div className="flex items-center gap-1 text-[10px] text-text-muted bg-[#141319] px-2 py-0.5 rounded border border-[#2A2932] w-fit">
                  <span className="text-white font-medium">{listing.rank || "Start"}</span>
                  <HiOutlineArrowNarrowRight className="w-3 h-3 text-arcane-gold" />
                  <span className="text-arcane-gold font-bold">
                    {listing.target_rank || "Goal"}
                  </span>
                </div>
              )}

              {categoryType === "items" && (
                <div className="flex items-center gap-1 text-[10px] text-text-muted">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#141319] border border-[#2A2932] text-gray-300">
                    <HiOutlineCube className="w-3 h-3 text-arcane-gold" /> Stock:{" "}
                    {listing.quantity || 1}
                  </span>
                  {listing.delivery_method && (
                    <span className="capitalize text-gray-400 truncate">
                      {listing.delivery_method.replace("_", " ")}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Style Seller & Reputation Footer */}
          <div className="pt-2.5 border-t border-[#2A2932]/70">
            <div className="flex items-center justify-between text-[11px] text-text-muted mb-2">
              {listing.seller?.username ? (
                <Link
                  className="relative z-20 min-w-0 flex gap-1 items-center hover:underline"
                  to={"/seller/" + encodeURIComponent(listing.seller.username)}
                >
                  {listing.seller.avatar_url && (
                    <img
                      loading="lazy"
                      className="w-5 h-5 rounded-full object-cover"
                      src={listing.seller.avatar_url}
                      alt=""
                    />
                  )}
                  <span className="truncate text-white">{listing.seller.username}</span>
                  {listing.seller.verified_seller && (
                    <HiOutlineShieldCheck
                      title="Verified seller"
                      className="text-blue-400 shrink-0"
                    />
                  )}
                </Link>
              ) : (
                <span>Seller</span>
              )}
              <span className="flex gap-1 items-center shrink-0 ml-1">
                {rating > 0 ? (
                  <>
                    <HiOutlineStar className="text-amber-300" />
                    {rating.toFixed(1)}
                  </>
                ) : (
                  "Unrated"
                )}
              </span>
            </div>

            {/* Price & Delivery Time */}
            <div className="flex flex-wrap gap-1 items-end justify-between">
              <div>
                <span className="text-[10px] text-text-muted block leading-none mb-0.5">
                  {categoryType === "items" ? "Price / Unit" : "Price"}
                </span>
                <span className="text-sm sm:text-base font-extrabold text-arcane-gold tracking-tight">
                  {renderPrice()}
                </span>
              </div>

              <div className="text-right text-[10px] text-text-muted flex items-center gap-1">
                <HiOutlineClock className="w-3 h-3 text-text-muted" />
                <span>{deliveryLabel(listing)}</span>
              </div>
            </div>
          </div>
        </div>
      </article>
    </motion.div>
  );
}
