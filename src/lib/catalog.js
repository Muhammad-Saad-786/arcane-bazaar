const keys = [
  "search",
  "game",
  "category",
  "type",
  "minPrice",
  "maxPrice",
  "server",
  "rank",
  "region",
  "platform",
  "serviceType",
  "deliveryMethod",
];

export function catalogQuery(params) {
  const filters = Object.fromEntries(keys.map((key) => [key, params.get(key) || ""]));
  filters.featured = params.get("featured") === "true";
  filters.instantDelivery = params.get("instantDelivery") === "true";
  filters.sortBy =
    params.get("sortBy") || (params.get("sort") === "trending" ? "popular" : "newest");
  const page = Number(params.get("page"));
  return {
    filters,
    currentPage: Number.isSafeInteger(page) && page > 0 && page < 1000000 ? page : 1,
  };
}

export function changeQuery(params, changes) {
  const next = new URLSearchParams(params);
  next.delete("page");
  for (const [key, value] of Object.entries(changes)) {
    if (key === "sortBy") next.delete("sort");
    if (!value || (key === "page" && value === 1)) next.delete(key);
    else next.set(key, value);
  }
  return next;
}

// Keep user punctuation out of PostgREST's compound filter syntax.
export function searchTerm(value) {
  return value
    .slice(0, 100)
    .replace(/[,()"\\%_*\p{Cc}]+/gu, " ")
    .trim();
}

export function coverImages(images = []) {
  return (images || [])
    .filter((image) => image?.url)
    .sort(
      (a, b) =>
        Number(!!b.is_cover) - Number(!!a.is_cover) ||
        (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity),
    );
}

export function available(listing) {
  return (
    listing?.status === "active" &&
    listing.approval_status === "approved" &&
    !(
      listing.category?.type === "items" &&
      listing.quantity != null &&
      Number(listing.quantity) <= 0
    )
  );
}

export function deliveryLabel(listing) {
  if (listing.instant_delivery || listing.delivery_type === "instant") return "Instant";
  const time = String(listing.delivery_time ?? "").trim();
  return /^\d+$/.test(time) ? time + " min" : time || "Ask seller";
}
