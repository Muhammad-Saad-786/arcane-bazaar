import { useEffect } from "react";
import { create } from "zustand";
import { supabase } from "./supabase";

export const topics = {
  buying: "Buying",
  selling: "Selling",
  payments: "Payments",
  disputes: "Disputes",
  account: "Account",
  security: "Security",
  faq: "FAQ",
};
const useLibrary = create((set, get) => ({
  articles: [],
  loading: false,
  error: false,
  loadedAt: 0,
  async load() {
    if (get().loading || Date.now() - get().loadedAt < 60000) return;
    set({ loading: true, error: false });
    try {
      const { data, error } = await supabase
        .from("articles")
        .select("slug,title,content,category,updated_at")
        .eq("is_published", true)
        .order("title");
      if (error) throw error;
      const articles = data
        .filter((a) => a.slug && a.title)
        .map((a) => ({
          ...a,
          href: "/help/article/" + encodeURIComponent(a.slug),
          text: (a.content || "")
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim(),
        }));
      set({ articles, loading: false, loadedAt: Date.now() });
    } catch {
      set({ loading: false, error: true });
    }
  },
}));
export function useHelp(active = true) {
  const library = useLibrary();
  const { load } = library;
  useEffect(() => {
    if (active) load();
  }, [active, load]);
  return library;
}
export function searchHelp(articles, query, t) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return articles.filter((a) => {
    const index = [a.title, a.text, a.category, t(topics[a.category] || a.category)]
      .join(" ")
      .toLowerCase();
    return terms.every((word) => index.includes(word));
  });
}
