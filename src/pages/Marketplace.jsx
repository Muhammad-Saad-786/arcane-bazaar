import { useT } from "../stores/useLanguageStore";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  HiOutlineSearch,
  HiOutlineFilter,
  HiOutlineX,
  HiOutlineLightningBolt,
  HiOutlineStar,
  HiOutlineUserGroup,
  HiOutlineCurrencyDollar,
  HiOutlineTrendingUp,
  HiOutlineCube,
  HiOutlineChevronDown,
} from "react-icons/hi";
import { catalogQuery, changeQuery } from "../lib/catalog";
import useNavbarStore from "../stores/useNavbarStore";
import useMarketplaceStore from "../stores/useMarketplaceStore";
import GameSelector from "../components/games/GameSelector";
import ListingCard from "../components/listings/ListingCard";
import SEO from "../components/ui/SEO";

const sortOptions = [
  { value: "newest", label: "Newest Arrivals" },
  { value: "price-low", label: "Price: Low to High" },
  { value: "price-high", label: "Price: High to Low" },
  { value: "popular", label: "Most Popular" },
];

const categoryTypeTabs = [
  { id: "", label: "All Offers", icon: null },
  { id: "account", label: "Accounts", icon: HiOutlineUserGroup },
  { id: "topup", label: "Top-ups", icon: HiOutlineLightningBolt },
  { id: "currency", label: "Currency", icon: HiOutlineCurrencyDollar },
  { id: "boosting", label: "Boosting", icon: HiOutlineTrendingUp },
  { id: "items", label: "Items & Skins", icon: HiOutlineCube },
];

const gameRanks = {
  "mobile-legends": [
    "Warrior",
    "Elite",
    "Master",
    "Grandmaster",
    "Epic",
    "Legend",
    "Mythic",
    "Mythical Honor",
    "Mythical Glory",
    "Mythical Immortal",
  ],
  valorant: [
    "Iron",
    "Bronze",
    "Silver",
    "Gold",
    "Platinum",
    "Diamond",
    "Ascendant",
    "Immortal",
    "Radiant",
  ],
  "league-of-legends": [
    "Iron",
    "Bronze",
    "Silver",
    "Gold",
    "Platinum",
    "Emerald",
    "Diamond",
    "Master",
    "Grandmaster",
    "Challenger",
  ],
  cs2: [
    "Silver",
    "Gold Nova",
    "Master Guardian",
    "Legendary Eagle",
    "Supreme",
    "Global Elite",
  ],
  default: ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Master"],
};

const SkeletonCard = () => (
  <div className="rounded-2xl bg-[#18171E] border border-[#2A2932] overflow-hidden animate-pulse">
    <div className="aspect-[16/10] bg-[#1E1D24]" />
    <div className="p-4 space-y-2.5">
      <div className="h-4 w-3/4 rounded bg-[#1E1D24]" />
      <div className="h-3 w-1/2 rounded bg-[#1E1D24]" />
      <div className="flex justify-between items-center pt-2">
        <div className="h-5 w-20 rounded bg-[#1E1D24]" />
        <div className="h-4 w-12 rounded bg-[#1E1D24]" />
      </div>
    </div>
  </div>
);

export default function Marketplace() {
  const t = useT();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const { listings, loading, error, totalCount, pageSize, fetchListings } =
    useMarketplaceStore();
  const { games, allCategories, error: catalogError, initialize } = useNavbarStore();
  const { filters, currentPage } = useMemo(
    () => catalogQuery(searchParams),
    [searchParams],
  );
  const categories = allCategories.filter(
    (c) =>
      (!filters.game || c.game?.slug === filters.game) &&
      (!filters.type || c.type === filters.type),
  );
  const results = useRef(null);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(true);
  const invalidRange =
    [filters.minPrice, filters.maxPrice].some(
      (v) => !Number.isFinite(Number(v)) || Number(v) < 0,
    ) || Boolean(filters.maxPrice && Number(filters.minPrice) > Number(filters.maxPrice));

  useEffect(() => {
    if (invalidRange) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        setPending(false);
        fetchListings({ filters, currentPage, pageSize, signal: controller.signal });
      },
      filters.search || filters.minPrice || filters.maxPrice || filters.server ? 280 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, currentPage, pageSize, fetchListings, invalidRange, retry]);

  const updateURLParams = (changes, replace = false) => {
    const next = changeQuery(searchParams, changes);
    if (next.toString() === searchParams.toString()) return;
    setPending(true);
    setSearchParams(next, { replace, preventScrollReset: true });
  };
  const setFilter = (key, value) =>
    updateURLParams(
      { [key]: value },
      ["search", "minPrice", "maxPrice", "server"].includes(key),
    );
  const setPage = (page) => {
    updateURLParams({ page });
    results.current?.scrollIntoView({ block: "start" });
  };

  const totalPages = Math.ceil(totalCount / pageSize);
  const currentGame = games.find((g) => g.slug === filters.game);
  const ranks = filters.game
    ? gameRanks[filters.game] || gameRanks.default
    : gameRanks.default;

  const handleGameSelect = (slug) =>
    updateURLParams({
      game: slug === "all" ? "" : slug,
      category: "",
      rank: "",
      server: "",
      region: "",
      platform: "",
    });
  const handleTypeSelect = (type) =>
    updateURLParams({
      type,
      category: "",
      rank: "",
      serviceType: "",
      deliveryMethod: "",
    });

  const activeFiltersCount = [
    filters.minPrice,
    filters.maxPrice,
    filters.server,
    filters.rank,
    filters.region,
    filters.platform,
    filters.serviceType,
    filters.deliveryMethod,
    filters.featured,
    filters.instantDelivery,
  ].filter(Boolean).length;

  return (
    <div className="min-h-screen bg-[#121118] text-white pt-3 sm:pt-6 pb-20">
      <SEO
        title={
          currentGame
            ? `${currentGame.name} For Sale  | Buy ${currentGame.name} `
            : "Gaming Marketplace"
        }
        description="Buy verified gaming accounts, currency top-ups, boosting services, and items safely on Arcane Bazaar."
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        {/* Marketplace Header Banner */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 mb-3 sm:pb-6 sm:mb-6 border-b border-[#2A2932]/70">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight">
                {currentGame ? currentGame.name : t("Marketplace")}
              </h1>
              {currentGame?.icon && (
                <img
                  src={currentGame.icon}
                  alt={currentGame.name}
                  className="w-7 h-7 object-contain rounded-lg bg-[#1E1D24] p-0.5 border border-[#2A2932]"
                />
              )}
            </div>
            <p className="text-text-muted text-xs sm:text-sm mt-1 flex items-center gap-2">
              <span role="status" className="text-arcane-gold font-semibold">
                {invalidRange
                  ? "Check price range"
                  : loading || pending
                    ? "Updating listings..."
                    : error
                      ? "Listings unavailable"
                      : totalCount.toLocaleString() + " " + t("Active listings")}
              </span>
            </p>
          </div>

          {/* Quick Search & Sort */}
          <div className="flex items-center gap-2 w-full md:w-auto">
            <div className="relative min-w-0 flex-1 md:w-72">
              <HiOutlineSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" />
              <input
                type="text"
                aria-label="Search listings"
                maxLength={100}
                value={filters.search}
                onChange={(e) => {
                  setFilter("search", e.target.value);
                }}
                placeholder={t("Search games and listings")}
                className="w-full bg-[#18171E] border border-[#2A2932] rounded-xl py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-gray-500 outline-none focus:border-arcane-gold/50 transition-all"
              />
              {filters.search && (
                <button
                  onClick={() => {
                    setFilter("search", "");
                  }}
                  aria-label="Clear listing search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-white"
                >
                  <HiOutlineX className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Sort listings"
              value={filters.sortBy}
              onChange={(e) => setFilter("sortBy", e.target.value)}
              className="bg-[#18171E] border border-[#2A2932] rounded-xl w-32 sm:w-auto px-2 sm:px-3.5 py-2.5 text-xs sm:text-sm text-white outline-none focus:border-arcane-gold/50 cursor-pointer"
            >
              {sortOptions.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#18171E]">
                  {t(opt.label)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Game Horizontal Selector */}
        <div className="mb-2 sm:mb-6">
          {catalogError && (
            <p role="alert" className="mb-3 text-sm">
              Some catalog data couldn't load.{" "}
              <button className="text-amber-300 underline" onClick={initialize}>
                Retry
              </button>
            </p>
          )}
          <select
            aria-label="Choose game"
            className="sm:hidden w-full p-2.5 text-sm rounded-xl border border-arcane-border bg-arcane-surface"
            value={filters.game}
            onChange={(e) => handleGameSelect(e.target.value)}
          >
            <option value="">{t("All games")}</option>
            {games.map((game) => (
              <option key={game.id} value={game.slug}>
                {game.name}
              </option>
            ))}
          </select>
          <div className="hidden sm:block">
            <GameSelector selected={filters.game} onSelect={handleGameSelect} showAll />
          </div>
        </div>

        {/* STYLE CATEGORY TABS */}
        <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-2 sm:mb-4 scrollbar-hide border-b border-[#2A2932]/40">
          {categoryTypeTabs.map((tab) => {
            const Icon = tab.icon;
            const isSelected = filters.type === tab.id;
            return (
              <button
                key={tab.id}
                aria-pressed={isSelected}
                onClick={() => handleTypeSelect(tab.id)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all ${
                  isSelected
                    ? "bg-arcane-gold text-[#141319] shadow-lg shadow-arcane-gold/10"
                    : "bg-[#18171E] text-text-muted hover:text-white hover:bg-[#1E1D24] border border-[#2A2932]"
                }`}
              >
                {Icon && <Icon className="w-4 h-4" />}
                {t(tab.id === "items" ? "Items" : tab.id ? tab.label : "All")}
              </button>
            );
          })}
        </div>

        {/* Dynamic Category Sub-filter & Quick Pills Toolbar */}
        <div className="bg-[#18171E]/90 border border-[#2A2932] rounded-2xl p-2.5 sm:p-4 mb-3 sm:mb-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Quick Flag Chips */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                aria-pressed={filters.instantDelivery}
                aria-label="Instant delivery"
                onClick={() => setFilter("instantDelivery", !filters.instantDelivery)}
                className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all ${
                  filters.instantDelivery
                    ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                    : "bg-[#141319] text-text-muted hover:text-white border border-[#2A2932]"
                }`}
              >
                <HiOutlineLightningBolt className="w-3.5 h-3.5" /> Instant
                <span className="hidden sm:inline">{t("Delivery")}</span>
              </button>

              <button
                aria-pressed={filters.featured}
                onClick={() => setFilter("featured", !filters.featured)}
                className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 rounded-lg text-[11px] sm:text-xs font-semibold transition-all ${
                  filters.featured
                    ? "bg-arcane-gold/20 text-arcane-gold border border-arcane-gold/30"
                    : "bg-[#141319] text-text-muted hover:text-white border border-[#2A2932]"
                }`}
              >
                <HiOutlineStar className="w-3.5 h-3.5" /> Featured
              </button>

              <button
                aria-expanded={showAdvancedFilters}
                onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
                className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-2 rounded-lg text-[11px] sm:text-xs font-semibold border transition-all ${
                  showAdvancedFilters || activeFiltersCount > 0
                    ? "bg-arcane-gold/10 text-arcane-gold border-arcane-gold/30"
                    : "bg-[#141319] text-text-muted hover:text-white border-[#2A2932]"
                }`}
              >
                <HiOutlineFilter className="w-3.5 h-3.5" /> Filters
                {activeFiltersCount > 0 && (
                  <span className="w-4 h-4 rounded-full bg-arcane-gold text-[#141319] text-[10px] flex items-center justify-center font-bold">
                    {activeFiltersCount}
                  </span>
                )}
                <HiOutlineChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showAdvancedFilters ? "rotate-180" : ""}`}
                />
              </button>
            </div>

            {/* Price Quick Filter */}
            <div
              className={
                (showAdvancedFilters ||
                filters.minPrice ||
                filters.maxPrice ||
                activeFiltersCount ||
                filters.type ||
                filters.search ||
                filters.category
                  ? "flex"
                  : "hidden sm:flex") + " items-center gap-2 flex-wrap"
              }
            >
              <div className="flex items-center bg-[#141319] border border-[#2A2932] rounded-lg px-2 py-1 text-xs">
                <span className="text-text-muted mr-1">USD</span>
                <input
                  type="number"
                  aria-label="Minimum price in USD"
                  min="0"
                  placeholder="Min"
                  value={filters.minPrice}
                  onChange={(e) => setFilter("minPrice", e.target.value)}
                  className="w-14 bg-transparent text-white outline-none text-xs"
                />
                <span className="text-text-muted mx-1">-</span>

                <input
                  type="number"
                  aria-label="Maximum price in USD"
                  min="0"
                  placeholder="Max"
                  value={filters.maxPrice}
                  onChange={(e) => setFilter("maxPrice", e.target.value)}
                  className="w-14 bg-transparent text-white outline-none text-xs"
                />
              </div>

              {(activeFiltersCount > 0 ||
                filters.search ||
                filters.type ||
                filters.category) && (
                <button
                  onClick={() => {
                    setSearchParams(filters.game ? { game: filters.game } : {});
                  }}
                  className="text-xs text-text-muted hover:text-red-400 underline transition-colors px-1"
                >
                  {t("Clear filters")}
                </button>
              )}
            </div>
          </div>

          {/* ADVANCED CATEGORY-SPECIFIC FILTER ACCORDION */}
          <AnimatePresence>
            {showAdvancedFilters && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="pt-4 mt-3 border-t border-[#2A2932] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs"
              >
                {/* Specific Category Sub-dropdown */}
                {categories.length > 0 && (
                  <div>
                    <label className="block text-text-muted mb-1 text-[11px]">
                      Sub-Category
                    </label>
                    <select
                      aria-label="category"
                      value={filters.category}
                      onChange={(e) => setFilter("category", e.target.value)}
                      className="w-full bg-[#141319] border border-[#2A2932] rounded-lg py-2 px-2.5 text-white outline-none"
                    >
                      <option value="">All Categories</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.slug}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Account Specific: Rank Dropdown */}
                {(!filters.type || filters.type === "account") && (
                  <div>
                    <label className="block text-text-muted mb-1 text-[11px]">Rank</label>
                    <select
                      aria-label="rank"
                      value={filters.rank}
                      onChange={(e) => setFilter("rank", e.target.value)}
                      className="w-full bg-[#141319] border border-[#2A2932] rounded-lg py-2 px-2.5 text-white outline-none"
                    >
                      <option value="">Any Rank</option>
                      {ranks.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Boosting Specific: Service Type */}
                {filters.type === "boosting" && (
                  <div>
                    <label className="block text-text-muted mb-1 text-[11px]">
                      Boosting Service
                    </label>
                    <select
                      aria-label="serviceType"
                      value={filters.serviceType}
                      onChange={(e) => setFilter("serviceType", e.target.value)}
                      className="w-full bg-[#141319] border border-[#2A2932] rounded-lg py-2 px-2.5 text-white outline-none"
                    >
                      <option value="">All Services</option>
                      <option value="rank_boost">Rank Boost</option>
                      <option value="win_boost">Net Wins Boost</option>
                      <option value="placement">Placement Matches</option>
                    </select>
                  </div>
                )}

                {/* Topup / Items Specific: Delivery Method */}
                {(filters.type === "topup" ||
                  filters.type === "items" ||
                  filters.type === "currency") && (
                  <div>
                    <label className="block text-text-muted mb-1 text-[11px]">
                      Delivery Method
                    </label>
                    <select
                      aria-label="deliveryMethod"
                      value={filters.deliveryMethod}
                      onChange={(e) => setFilter("deliveryMethod", e.target.value)}
                      className="w-full bg-[#141319] border border-[#2A2932] rounded-lg py-2 px-2.5 text-white outline-none"
                    >
                      <option value="">Any Method</option>
                      <option value="login">Account Login</option>
                      <option value="redeem_code">Redeem Code</option>
                      <option value="gifting">In-Game Gift</option>
                      <option value="direct_trade">Direct Trade</option>
                    </select>
                  </div>
                )}

                {/* Server Filter */}
                <div>
                  <label className="block text-text-muted mb-1 text-[11px]">
                    Server / Realm
                  </label>
                  <input
                    type="text"
                    aria-label="server"
                    value={filters.server}
                    onChange={(e) => setFilter("server", e.target.value)}
                    placeholder="e.g. NA / EU / Global"
                    className="w-full bg-[#141319] border border-[#2A2932] rounded-lg py-2 px-2.5 text-white outline-none"
                  />
                </div>

                {/* Platform Filter */}
                <div>
                  <label className="block text-text-muted mb-1 text-[11px]">Platform</label>
                  <select
                    aria-label="platform"
                    value={filters.platform}
                    onChange={(e) => setFilter("platform", e.target.value)}
                    className="w-full bg-[#141319] border border-[#2A2932] rounded-lg py-2 px-2.5 text-white outline-none"
                  >
                    <option value="">All Platforms</option>
                    <option value="PC">PC</option>
                    <option value="Mobile">Mobile (iOS / Android)</option>
                    <option value="PlayStation">PlayStation</option>
                    <option value="Xbox">Xbox</option>
                  </select>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* LISTINGS GRID */}
        <div ref={results} aria-busy={!invalidRange && (loading || pending)}>
          {invalidRange ? (
            <p role="alert" className="p-6 text-amber-300">
              Enter non-negative prices with a minimum at or below the maximum.
            </p>
          ) : pending || loading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
              {Array.from({ length: 10 }).map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : error ? (
            <div role="alert" className="py-16 text-center">
              <p className="mb-4">Listings couldn't load. Your filters are saved.</p>
              <button className="btn-gold" onClick={() => setRetry((n) => n + 1)}>
                Try again
              </button>
            </div>
          ) : listings.length === 0 ? (
            <div className="text-center py-20 bg-[#18171E]/50 border border-[#2A2932] rounded-2xl">
              <p className="text-white text-base font-semibold">
                {currentPage > 1
                  ? "No more listings on this page"
                  : "No listings match your criteria"}
              </p>
              <p className="text-text-muted text-xs mt-1">
                Try resetting filters or searching for different terms.
              </p>
              <button
                onClick={() => {
                  if (currentPage > 1) return setPage(1);
                  setSearchParams({});
                }}
                className="mt-4 px-4 py-2 bg-arcane-gold text-[#141319] font-bold text-xs rounded-xl hover:bg-arcane-gold/90 transition-all"
              >
                {currentPage > 1 ? "Return to first page" : "Reset all filters"}
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4">
                {listings.map((listing) => (
                  <ListingCard key={listing.id} listing={listing} />
                ))}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex justify-center items-center flex-wrap gap-2 mt-8">
                  <button
                    onClick={() => setPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-[#18171E] border border-[#2A2932] hover:border-arcane-gold/50 disabled:opacity-30 transition-all"
                  >
                    Prev
                  </button>
                  {Array.from(
                    { length: Math.min(totalPages, 5) },
                    (_, i) => Math.max(1, Math.min(totalPages - 4, currentPage - 2)) + i,
                  ).map((page) => (
                    <button
                      key={page}
                      aria-current={page === currentPage ? "page" : undefined}
                      onClick={() => setPage(page)}
                      className={`w-9 h-9 rounded-xl text-xs font-bold transition-all ${
                        currentPage === page
                          ? "bg-arcane-gold text-[#141319] shadow-md shadow-arcane-gold/20"
                          : "text-white bg-[#18171E] border border-[#2A2932] hover:border-arcane-gold/50"
                      }`}
                    >
                      {page}
                    </button>
                  ))}
                  <button
                    onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                    disabled={currentPage === totalPages}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-[#18171E] border border-[#2A2932] hover:border-arcane-gold/50 disabled:opacity-30 transition-all"
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
