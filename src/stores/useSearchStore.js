import { create } from "zustand";
import { supabase } from "../lib/supabase";
import { searchTerm } from "../lib/catalog";

let timer;
let request;
const useSearchStore = create((set, get) => ({
  query: "",
  results: [],
  loading: false,
  error: false,
  setQuery(query) {
    get().closeResults();
    const term = searchTerm(query);
    set({ query, loading: term.length >= 2, results: [], error: false });
    if (term.length < 2) return;
    const controller = new AbortController();
    request = controller;
    timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from("listings")
        .select(
          "id,title,price,game:games(name,icon),category:listing_categories(type),images:listing_images(url,is_cover)",
        )
        .eq("status", "active")
        .eq("approval_status", "approved")
        .or(`title.ilike.%${term}%,description.ilike.%${term}%`)
        .order("views", { ascending: false })
        .limit(6)
        .abortSignal(controller.signal);
      if (!controller.signal.aborted)
        set({ results: data || [], error: !!error, loading: false });
    }, 240);
  },
  clearSearch: () => get().setQuery(""),
  closeResults() {
    clearTimeout(timer);
    request?.abort();
    set({ loading: false });
  },
}));

export default useSearchStore;
