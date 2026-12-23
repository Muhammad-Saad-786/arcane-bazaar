import { listingFields } from "../lib/listingFields";
import { create } from "zustand";
import { supabase } from "../lib/supabase";

const useNavbarStore = create((set, get) => ({
  games: [],
  allCategories: [],
  trendingListings: [],
  loaded: false,
  fetchedAt: 0,
  loading: false,
  error: false,

  // Fetch ALL data once when app loads
  initialize: async () => {
    if (get().loading || (get().loaded && Date.now() - get().fetchedAt < 60000)) return;
    set({ loading: true, error: false });

    const [gamesRes, categoriesRes, listingsRes] = await Promise.all([
      supabase
        .from("games")
        .select("id, name, slug, icon")
        .eq("is_active", true)
        .order("sort_order"),
      supabase
        .from("listing_categories")
        .select("*, game:games(name, slug, icon)")
        .order("type"),
      supabase
        .from("listings")
        .select(
          `${listingFields}, game:games(name, slug, icon), category:listing_categories(name, type), seller:profiles!seller_id(username, rating, verified_seller, avatar_url), images:listing_images(url, is_cover, sort_order)`,
        )
        .eq("status", "active")
        .eq("approval_status", "approved")
        .order("views", { ascending: false })
        .limit(12),
    ]);

    set({
      games: gamesRes.data || [],
      allCategories: categoriesRes.data || [],
      trendingListings: listingsRes.data || [],
      fetchedAt: Date.now(),
      loaded: !gamesRes.error && !categoriesRes.error && !listingsRes.error,
      loading: false,
      error: Boolean(gamesRes.error || categoriesRes.error || listingsRes.error),
    });
  },

  // Get categories by type (filtered instantly from cache)
  getCategoriesByType: (type) => {
    return get().allCategories.filter((c) => c.type === type);
  },

  // Get trending by type
  getTrendingByType: (type) => {
    const { allCategories } = get();
    const typeCategoryIds = allCategories
      .filter((c) => c.type === type)
      .map((c) => c.id);
    return get().trendingListings.filter((l) =>
      typeCategoryIds.includes(l.category_id),
    );
  },
}));

export default useNavbarStore;
