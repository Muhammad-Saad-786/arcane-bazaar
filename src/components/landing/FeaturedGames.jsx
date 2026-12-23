import { useT } from "../../stores/useLanguageStore";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Search } from "lucide-react";
import useNavbarStore from "../../stores/useNavbarStore";

export default function FeaturedGames() {
  const t = useT();
  const { games, loading, loaded, error, initialize } = useNavbarStore();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const matches = games.filter((game) =>
    game.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const visible = expanded || query.trim() ? matches : matches.slice(0, 10);
  return (
    <section className="section-container pt-10 pb-4">
      <div className="flex flex-wrap gap-4 items-center justify-between mb-5">
        <h2 className="text-2xl font-display font-extrabold tracking-tight">
          {t("Browse games")}
        </h2>
        <label className="flex gap-2 items-center bg-arcane-surface rounded-xl border border-arcane-border px-3 focus-within:border-amber-400 w-full sm:w-64">
          <Search size={16} className="text-text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Find a game"
            placeholder={t("Find a game")}
            className="py-2.5 text-sm min-w-0 w-full outline-none"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="mb-4 text-sm text-text-secondary">
          Some catalog data couldn't load.{" "}
          <button onClick={initialize} className="text-amber-300 underline">
            Retry
          </button>
        </p>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {!loaded &&
          !games.length &&
          (loading || !error) &&
          Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="animate-pulse h-20 bg-arcane-surface rounded-2xl" />
          ))}
        {visible.map((game) => (
          <Link
            key={game.id}
            to={"/marketplace?game=" + encodeURIComponent(game.slug)}
            className="group flex gap-3 items-center rounded-2xl p-3 min-h-20 bg-arcane-surface border border-white/5 hover:border-purple-400/60 hover:bg-arcane-elevated transition-colors"
          >
            {game.icon && (
              <img
                src={game.icon}
                alt=""
                loading="lazy"
                className="w-9 h-9 sm:w-12 sm:h-12 object-contain rounded-xl"
              />
            )}
            <span className="text-xs sm:text-sm font-semibold [overflow-wrap:anywhere]">
              {game.name}
            </span>
            <ArrowUpRight
              size={15}
              className="hidden sm:block ml-auto shrink-0 text-text-muted group-hover:text-amber-300"
            />
          </Link>
        ))}
      </div>
      {loaded && !visible.length && (
        <p role="status" className="text-text-secondary text-sm">
          No games found.{" "}
          <button className="underline" onClick={() => setQuery("")}>
            Clear search
          </button>
        </p>
      )}
      {!query.trim() && games.length > 10 && (
        <button
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className="block mx-auto mt-5 text-sm font-semibold text-amber-300 hover:underline"
        >
          {expanded ? t("Show less") : t("View all") + " (" + games.length + ")"}
        </button>
      )}
    </section>
  );
}
