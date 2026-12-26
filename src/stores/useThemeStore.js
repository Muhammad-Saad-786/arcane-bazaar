import { create } from "zustand";

const STORAGE_KEY = "zaza_store_theme";

function readInitialTheme() {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage failures
  }
  return "dark";
}

function applyThemeToDom(theme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
}

const initial = readInitialTheme();
applyThemeToDom(initial);

const useThemeStore = create((set, get) => ({
  theme: initial,
  setTheme: (next) => {
    const resolved = next === "light" ? "light" : "dark";
    applyThemeToDom(resolved);
    try {
      window.localStorage.setItem(STORAGE_KEY, resolved);
    } catch {
      // Ignore storage failures
    }
    set({ theme: resolved });
  },
  toggleTheme: () => {
    const next = get().theme === "dark" ? "light" : "dark";
    get().setTheme(next);
  },
}));

export default useThemeStore;
