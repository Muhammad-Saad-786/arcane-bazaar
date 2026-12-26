import { Moon, Sun } from "lucide-react";
import useThemeStore from "../../stores/useThemeStore";

export default function ThemeToggle({ className = "" }) {
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      className={`p-2 rounded-xl border border-transparent hover:border-arcane-border hover:bg-arcane-surface text-text-secondary hover:text-text-primary transition-colors ${className}`}
    >
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
