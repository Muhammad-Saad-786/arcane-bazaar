import { create } from "zustand";
import { locales, translate } from "../lib/translations";
const names = [
  "English",
  "Bahasa Indonesia",
  "Filipino",
  "Bahasa Melayu",
  "العربية",
  "Español",
  "中文",
];
const languages = locales.map((code, i) => ({ code, name: names[i] }));
function normalize(code) {
  const locale = { ph: "fil", my: "ms" }[code] || code;
  return locales.includes(locale) ? locale : "en";
}
function initial() {
  try {
    return normalize(localStorage.getItem("arcane_lang"));
  } catch {
    return "en";
  }
}
function apply(code) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = code;
    document.documentElement.dir = code === "ar" ? "rtl" : "ltr";
  }
  return { currentLang: code, t: (key) => translate(key, code) };
}
const useLanguageStore = create((set, get) => ({
  languages,
  ...apply(initial()),
  setLanguage(value) {
    const code = normalize(value);
    try {
      localStorage.setItem("arcane_lang", code);
    } catch {
      /* session only */
    }
    set(apply(code));
  },
  getCurrentLanguage: () => languages.find((l) => l.code === get().currentLang),
}));
export const useT = () => useLanguageStore((s) => s.t);
export default useLanguageStore;
