import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search, X, Loader2, ArrowUpRight, Gamepad2 } from "lucide-react";
import useNavbarStore from "../../stores/useNavbarStore";
import useSearchStore from "../../stores/useSearchStore";
import useCurrencyStore from "../../stores/useCurrencyStore";
import { useT } from "../../stores/useLanguageStore";
import ListingImage from "../listings/ListingImage";

export default function SmartSearch() {
  const t = useT(),
    navigate = useNavigate();
  const panel = useId();
  const root = useRef(null),
    input = useRef(null);
  const [open, setOpen] = useState(false);
  const {
    games,
    trendingListings,
    initialize,
    loading: fetching,
    error: failed,
  } = useNavbarStore();
  const {
    query,
    setQuery,
    results,
    loading,
    error,
    clearSearch,
    closeResults,
  } = useSearchStore();
  const format = useCurrencyStore((s) => s.formatPrice);
  const term = query.trim().toLowerCase();
  const matches = games
    .filter((game) => game.name.toLowerCase().includes(term))
    .slice(0, term ? 5 : 6);
  const offers = term ? results : trendingListings.slice(0, 5);
  const busy = term ? loading : fetching;
  const problem = term ? error : failed;
  function close() {
    setOpen(false);
    closeResults();
  }
  function select() {
    close();
    clearSearch();
    input.current?.blur();
  }
  useEffect(() => {
    const key = (e) => {
      if (!input.current?.offsetWidth) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current.focus();
      }
      if (
        e.key === "Escape" &&
        root.current?.contains(document.activeElement)
      ) {
        setOpen(false);
        closeResults();
        input.current.blur();
      }
    };
    const outside = (e) => {
      if (root.current?.offsetWidth && !root.current.contains(e.target)) {
        setOpen(false);
        closeResults();
      }
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
    };
  }, [closeResults]);
  const all = term
    ? "/marketplace?search=" + encodeURIComponent(query.trim())
    : "/marketplace?sortBy=popular";
  return (
    <div
      className="relative w-full"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && e.relatedTarget)
          close();
      }}
    >
      <form
        className="flex items-center gap-2.5 px-3.5 rounded-xl bg-white/5 border border-white/10 focus-within:border-amber-400/60"
        onSubmit={(e) => {
          e.preventDefault();
          navigate(all);
          select();
        }}
      >
        <Search size={17} className="text-zinc-400" />
        <input
          ref={input}
          aria-label={t("Search games and listings")}
          aria-expanded={open}
          role="combobox"
          aria-haspopup="dialog"
          aria-controls={open ? panel : undefined}
          autoComplete="off"
          maxLength={100}
          value={query}
          placeholder={t("Search games and listings")}
          className="min-w-0 flex-1 outline-none bg-transparent text-sm py-2.5"
          onChange={(e) => {
            setOpen(true);
            setQuery(e.target.value);
          }}
          onClick={() => setOpen(true)}
          onFocus={() => {
            setOpen(true);
            initialize();
            if (term) setQuery(query);
          }}
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              clearSearch();
              input.current.focus();
            }}
          >
            <X size={16} />
          </button>
        ) : (
          <kbd className="hidden lg:block text-xs text-zinc-400">Ctrl K</kbd>
        )}
      </form>
      {open && (
        <div
          id={panel}
          role="dialog"
          aria-label={t("Marketplace")}
          className="absolute top-full inset-x-0 mt-2 rounded-xl shadow-2xl shadow-black/60 bg-[#1c1b22] border border-white/10 p-3 max-h-[min(68dvh,550px)] overflow-y-auto overscroll-contain z-[70]"
        >
          {matches.length > 0 && (
            <>
              <h3 className="text-xs font-medium text-zinc-400 px-1 mb-2">
                {t("Browse games")}
              </h3>
              <div className="grid grid-cols-2 gap-1">
                {matches.map((g) => (
                  <Link
                    key={g.id}
                    to={"/marketplace?game=" + encodeURIComponent(g.slug)}
                    onClick={select}
                    className="flex items-center gap-2 p-2 hover:bg-white/5 rounded-lg min-w-0 text-xs"
                  >
                    {g.icon ? (
                      <img
                        className="size-7 object-cover rounded-md"
                        src={g.icon}
                        alt=""
                      />
                    ) : (
                      <Gamepad2 size={20} />
                    )}
                    <span className="truncate">{g.name}</span>
                  </Link>
                ))}
              </div>
            </>
          )}
          {offers.length > 0 && (
            <h3 className="text-xs text-zinc-400 px-1 mt-3 mb-1">
              {t(term ? "Offers" : "Trending offers")}
            </h3>
          )}
          {offers.map((l) => (
            <Link
              key={l.id}
              to={"/listing/" + l.id}
              onClick={select}
              className="flex gap-3 items-center p-2 rounded-lg hover:bg-white/5"
            >
              <div className="shrink-0 w-12 h-9 bg-black/25 grid place-items-center rounded-md overflow-hidden">
                <ListingImage listing={l} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{l.title}</p>
                <p className="text-zinc-400 text-xs truncate">{l.game?.name}</p>
              </div>
              <span className="text-xs font-medium text-amber-300">
                {format(l.price)}
              </span>
            </Link>
          ))}
          {busy ? (
            <Loader2 className="mx-auto animate-spin my-4" size={18} />
          ) : problem ? (
            <button
              className="p-3 text-amber-300"
              onClick={() => (term ? setQuery(query) : initialize())}
            >
              {t("Retry")}
            </button>
          ) : (
            !matches.length &&
            !offers.length && (
              <p className="text-sm text-center p-4">{t("No results")}</p>
            )
          )}
          <Link
            onClick={select}
            className="mt-2 border-t border-white/10 pt-3 px-2 text-sm flex items-center justify-between text-amber-300"
            to={all}
          >
            {t("Explore marketplace")} <ArrowUpRight size={16} />
          </Link>
        </div>
      )}
    </div>
  );
}
