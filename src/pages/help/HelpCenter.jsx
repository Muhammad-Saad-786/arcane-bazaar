import { createElement, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ShoppingBag,
  Store,
  Wallet,
  Scale,
  UserRound,
  LockKeyhole,
  CircleHelp,
  Search,
  ArrowUpRight,
  ChevronRight,
  Mail,
  BookOpen,
  X,
} from "lucide-react";
import { useT } from "../../stores/useLanguageStore";
import { useHelp, searchHelp, topics } from "../../lib/help";
import Logo from "../../components/shared/Logo";
import LanguageSelector from "../../components/ui/LanguageSelector";
import SEO from "../../components/ui/SEO";

const icons = {
  buying: ShoppingBag,
  selling: Store,
  payments: Wallet,
  disputes: Scale,
  account: UserRound,
  security: LockKeyhole,
  faq: CircleHelp,
};
const paths = {
  buying: "/dashboard/orders",
  selling: "/seller-dashboard",
  payments: "/dashboard/wallet",
  disputes: "/dashboard/orders",
  account: "/dashboard/settings",
  security: "/dashboard/settings",
  faq: "/safety",
};
const tags = new Set(["h2", "h3", "p", "ul", "ol", "li", "strong", "em", "br"]);
function renderGuide(html, title) {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const first = doc.body.firstElementChild;
  if (
    first?.localName === "h2" &&
    first.textContent.trim().toLowerCase() === title.trim().toLowerCase()
  )
    first.remove();
  function render(node, i) {
    if (node.nodeType === 3) return node.textContent;
    if (!tags.has(node.localName)) return null;
    return createElement(
      node.localName,
      { key: i },
      node.localName === "br" ? undefined : Array.from(node.childNodes, render),
    );
  }
  return Array.from(doc.body.childNodes, render);
}
function GuideList({ rows }) {
  const t = useT();
  return (
    <div className="divide-y divide-white/10">
      {rows.map((a) => (
        <Link className="flex items-center gap-4 py-4 group" key={a.slug} to={a.href}>
          <div className="min-w-0 flex-1">
            <div className="text-xs text-zinc-400">
              {t(topics[a.category] || a.category)}
            </div>
            <h3
              lang="en"
              dir="auto"
              className="font-medium text-[15px] mt-1 group-hover:text-amber-300"
            >
              {a.title}
            </h3>
          </div>
          <ChevronRight
            className="text-zinc-500 group-hover:text-amber-300 rtl:rotate-180"
            size={16}
          />
        </Link>
      ))}
    </div>
  );
}
export default function HelpCenter({ embedded = false }) {
  const { category, slug } = useParams();
  const { articles, loading, error, load, loadedAt } = useHelp();
  const t = useT();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") || "";
  const article = articles.find((a) => a.slug === slug);
  const active = article?.category || category;
  const body = useMemo(() => renderGuide(article?.content, article?.title), [article]);
  const groups = [
    ...new Set([
      ...Object.keys(topics),
      ...articles.map((a) => a.category).filter(Boolean),
    ]),
  ];
  const rows = searchHelp(
    articles.filter((a) => !category || a.category === category),
    query,
    t,
  );
  const related = articles.filter((a) => a.category === active && a.slug !== slug);
  const more = related.length
    ? related
    : articles.filter((a) => a.slug !== slug).slice(0, 3);
  const title = article?.title || (active ? t(topics[active] || active) : t("Help center"));
  return (
    <div className={embedded ? "" : "min-h-screen bg-[#111116]"}>
      <SEO title={title + " | Arcane Bazaar"} />
      {!embedded && (
        <header className="border-b border-white/10">
          <div className="max-w-6xl mx-auto px-5 h-16 flex items-center gap-5">
            <Logo size="sm" />
            <Link
              to="/help"
              className="border-s border-white/15 ps-5 text-sm hidden sm:block"
            >
              {t("Help center")}
            </Link>
            <div className="ms-auto">
              <LanguageSelector />
            </div>
          </div>
        </header>
      )}
      <div className={embedded ? "" : "max-w-6xl mx-auto px-5 py-8 md:py-12"}>
        {slug || category ? (
          <nav className="flex items-center gap-2 text-sm text-zinc-400 mb-7">
            <Link className="hover:text-amber-300" to="/help">
              {t("Help center")}
            </Link>
            {active && (
              <>
                <ChevronRight size={14} className="rtl:rotate-180" />
                <Link to={"/help/category/" + encodeURIComponent(active)}>
                  {t(topics[active] || active)}
                </Link>
              </>
            )}
          </nav>
        ) : null}
        {!slug && (
          <div className="mb-8">
            <h1 className="font-display text-3xl sm:text-4xl tracking-tight font-bold">
              {category ? title : t("How can we help?")}
            </h1>
            <div className="mt-5 flex max-w-2xl items-center gap-3 px-4 py-3 rounded-xl border border-white/15 bg-white/5 focus-within:border-amber-300/70">
              <Search size={19} className="text-amber-300" />
              <input
                className="outline-none bg-transparent flex-1 min-w-0 text-sm"
                value={query}
                aria-label={t("Search articles")}
                placeholder={t("Search articles")}
                onChange={(e) =>
                  setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })
                }
              />
              {query && (
                <button aria-label="Clear search" onClick={() => setParams({})}>
                  <X size={17} />
                </button>
              )}
            </div>
          </div>
        )}
        <div className="grid md:grid-cols-[215px_minmax(0,1fr)] gap-7 md:gap-12 items-start">
          <aside className="min-w-0 md:sticky md:top-6">
            <nav className="flex md:flex-col gap-1 overflow-x-auto pb-2">
              {["", ...groups].map((key) => {
                const Icon = icons[key] || BookOpen;
                const selected = (active || "") === key;
                return (
                  <Link
                    key={key}
                    to={key ? "/help/category/" + encodeURIComponent(key) : "/help"}
                    aria-current={selected ? "page" : undefined}
                    className={
                      "flex items-center gap-3 whitespace-nowrap text-sm rounded-lg px-3 py-2.5 " +
                      (selected
                        ? "bg-amber-300/10 text-amber-300"
                        : "text-zinc-300 hover:bg-white/5")
                    }
                  >
                    <Icon size={16} />
                    {t(key ? topics[key] || key : "All articles")}
                    <span className="text-xs ms-auto text-zinc-400">
                      {loadedAt
                        ? articles.filter((a) => !key || a.category === key).length
                        : ""}
                    </span>
                  </Link>
                );
              })}
            </nav>
          </aside>
          <section className="min-w-0 max-w-3xl">
            {error ? (
              <div role="alert">
                We couldn’t load the guides.{" "}
                <button className="underline text-amber-300" onClick={load}>
                  {t("Retry")}
                </button>
              </div>
            ) : loading || !loadedAt ? (
              <div
                role="status"
                className="animate-pulse h-28 bg-white/5 rounded-xl"
                aria-label="Loading articles"
              />
            ) : slug && article ? (
              <>
                <article lang="en" dir="ltr">
                  <h1 className="text-3xl font-bold tracking-tight">{article.title}</h1>
                  <div className="mt-6 text-[15px] leading-7 break-words text-zinc-300 [&_p]:my-3 [&_h2]:mt-7 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-white [&_h3]:text-white [&_h3]:mt-6 [&_h3]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_li]:my-2 [&_li]:marker:text-amber-300 [&_ul]:ps-5 [&_ol]:ps-5">
                    {body}
                  </div>
                </article>
                {paths[active] && (
                  <Link
                    className="mt-6 text-amber-300 inline-flex items-center gap-2 text-sm"
                    to={paths[active]}
                  >
                    {t(
                      {
                        selling: "Dashboard",
                        payments: "Wallet",
                        account: "Settings",
                        security: "Settings",
                        faq: "Safety center",
                      }[active] || "Orders",
                    )}
                    <ArrowUpRight size={16} />
                  </Link>
                )}
                <h2 className="mt-10 pt-6 border-t border-white/10 font-semibold">
                  {t("Related articles")}
                </h2>
                <GuideList rows={more} />
              </>
            ) : slug || !rows.length ? (
              <div className="py-8">
                <h2 className="mb-3">{t("No results")}</h2>
                <Link className="text-amber-300" to="/help">
                  {t("All articles")}
                </Link>
              </div>
            ) : (
              <>
                {!active && !query && (
                  <div className="grid gap-2 sm:grid-cols-2 mb-8">
                    {[
                      "how-to-place-order",
                      "seller-withdrawals",
                      "account-security",
                      "dispute-resolution",
                    ]
                      .map((key) => articles.find((a) => a.slug === key))
                      .filter(Boolean)
                      .map((a) => (
                        <Link
                          key={a.slug}
                          to={a.href}
                          className="flex items-center justify-between rounded-xl bg-white/[.035] px-4 py-4 border border-white/10 text-sm hover:border-amber-300/50 gap-3"
                        >
                          <span dir="auto">{a.title}</span>
                          <ArrowUpRight size={16} className="text-amber-300 shrink-0" />
                        </Link>
                      ))}
                  </div>
                )}
                <h2 className="font-semibold pb-3 border-b border-white/10">
                  {category ? title : t("All articles")}{" "}
                  <span className="text-zinc-400 text-sm ms-1">{rows.length}</span>
                </h2>
                <GuideList rows={rows} />
              </>
            )}
            <a
              href="mailto:support@arcanebazaar.com"
              className="inline-flex items-center gap-2 text-sm mt-7 text-amber-300"
            >
              <Mail size={16} />
              {t("Contact support")}
            </a>
          </section>
        </div>
      </div>
    </div>
  );
}
