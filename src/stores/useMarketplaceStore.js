import { listingFields } from "../lib/listingFields";
import { create } from "zustand";
import { supabase } from "../lib/supabase";

import { searchTerm } from "../lib/catalog";

const useMarketplaceStore = create((set) => ({
  listings: [],
  games: [],
  loading: true,
  error: false,
  totalCount: 0,
  pageSize: 15,
  fetchGames: async () => {
    const { data, error } = await supabase
      .from("games")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (!error && data) {
      set({ games: data });
    }
    return data || [];
  },

  fetchListings: async ({ filters, currentPage, pageSize, signal }) => {
    set({ loading: true, error: false });
    try {
      let query = supabase
        .from("listings")
        .select(
          `
            ${listingFields},
            game:games!inner(id, name, slug, icon),
            category:listing_categories!inner(id, name, slug, type),
            seller:profiles!seller_id(id, username, verified_seller, rating, avatar_url),
            images:listing_images(id, url, is_cover, sort_order)
          `,
          { count: "exact" },
        )
        .eq("status", "active")
        .eq("approval_status", "approved");

      // Game slug filter
      if (filters.game && filters.game !== "all") {
        query = query.eq("game.slug", filters.game);
      }

      // Category Type Tab filter (Accounts, Top-up, Boosting, Items)
      if (filters.type) {
        query = query.eq("category.type", filters.type);
      }

      // Specific Category Slug filter
      if (filters.category) {
        query = query.eq("category.slug", filters.category);
      }

      // Search keyword filter
      const term = searchTerm(filters.search);
      if (term) {
        query = query.or(
          `title.ilike.%${term}%,description.ilike.%${term}%,item_name.ilike.%${term}%`,
        );
      }

      // Price ranges
      if (filters.minPrice && !Number.isNaN(Number(filters.minPrice))) {
        query = query.gte("price", parseFloat(filters.minPrice));
      }
      if (filters.maxPrice && !Number.isNaN(Number(filters.maxPrice))) {
        query = query.lte("price", parseFloat(filters.maxPrice));
      }

      // Specifications
      if (filters.server) query = query.eq("server", filters.server);
      if (filters.region) query = query.eq("region", filters.region);
      if (filters.platform) query = query.eq("platform", filters.platform);
      if (filters.rank) query = query.eq("rank", filters.rank);
      if (filters.serviceType) query = query.eq("service_type", filters.serviceType);
      if (filters.deliveryMethod)
        query = query.eq("delivery_method", filters.deliveryMethod);

      // Quick flags
      if (filters.featured) query = query.eq("is_featured", true);
      if (filters.instantDelivery) {
        query = query.or("instant_delivery.eq.true,delivery_type.eq.instant");
      }

      // Sorting
      switch (filters.sortBy) {
        case "price-low":
          query = query.order("price", { ascending: true });
          break;
        case "price-high":
          query = query.order("price", { ascending: false });
          break;
        case "popular":
          query = query.order("views", { ascending: false });
          break;
        case "oldest":
          query = query.order("created_at", { ascending: true });
          break;
        case "newest":
        default:
          query = query.order("created_at", { ascending: false });
          break;
      }

      // Pagination
      const from = (currentPage - 1) * pageSize;
      const to = from + pageSize - 1;
      query = query.order("id").range(from, to).abortSignal(signal);

      const { data, count, error } = await query;

      if (signal.aborted) return;
      if (error) throw error;
      set({ listings: data || [], totalCount: count || 0, loading: false });
    } catch (error) {
      if (signal.aborted) return;
      console.error("Marketplace fetch error:", error);
      set({ error: true, listings: [], totalCount: 0, loading: false });
    }
  },
}));

export default useMarketplaceStore;
