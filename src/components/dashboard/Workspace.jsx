import { useState, useEffect } from "react";
import { Link, NavLink, Outlet, useNavigate, useLocation } from "react-router-dom";
import {
  Menu,
  X,
  LogOut,
  ShoppingBag,
  Wallet,
  Headphones,
  Settings,
  Star,
  Store,
  ChartNoAxesCombined,
  Mail,
  Bell,
  Heart,
  TrendingUp,
  Tags,
  MessageSquareText,
  LayoutDashboard,
  Layers,
  Plus,
  ArrowUpRight,
  ShieldCheck,
} from "lucide-react";
import Logo from "../shared/Logo";
import LanguageSelector from "../ui/LanguageSelector";
import CurrencySelector from "../ui/CurrencySelector";
import ThemeToggle from "../ui/ThemeToggle";
import SmartSearch from "../search/SmartSearch";
import useAuthStore from "../../stores/useAuthStore";
import useNotificationStore from "../../stores/useNotificationStore";
import { useT } from "../../stores/useLanguageStore";
const buyer = [
  [
    ["Orders", "orders", ShoppingBag],
    ["Offers", "offers", Tags],
    ["Boosting", "boosting", TrendingUp],
    ["Saved listings", "/saved", Heart],
    ["Wallet", "wallet", Wallet],
    ["Loyalty", "loyalty", Star],
  ],
  [
    ["Messages", "messages", Mail],
    ["Notifications", "notifications", Bell],
    ["Feedback", "feedback", MessageSquareText],
  ],
  [
    ["Settings", "settings", Settings],
    ["Support", "support", Headphones],
  ],
];
const seller = [
  [
    ["Dashboard", "", LayoutDashboard],
    ["Orders", "orders", ShoppingBag],
    ["My Listings", "listings", Layers],
    ["Revenue", "revenue", Wallet],
    ["Analytics", "analytics", ChartNoAxesCombined],
  ],
  [
    ["Messages", "messages", Mail],
    ["Notifications", "/dashboard/notifications", Bell],
    ["Profile & Reviews", "profile", Star],
  ],
  [
    ["Settings", "settings", Settings],
    ["Support", "/help", Headphones],
  ],
];
export default function Workspace({ merchant = false }) {
  const t = useT(),
    navigate = useNavigate(),
    { pathname } = useLocation();
  const { profile, signOut } = useAuthStore();
  const unreadNotifications = useNotificationStore((s) => s.unreadCount);
  const [drawer, setDrawer] = useState(false);
  const groups = merchant ? seller : buyer;
  const prefix = merchant ? "/seller-dashboard" : "/dashboard";
  const resolve = (p) => (p.startsWith("/") ? p : p ? prefix + "/" + p : prefix);
  const account = merchant ? "Seller" : "Buyer";
  const target = merchant
    ? "/dashboard/orders"
    : profile?.is_seller_verified
      ? "/seller-dashboard"
      : "/become-seller";
  useEffect(() => {
    if (!drawer) return;
    const escape = (e) => {
      if (e.key === "Escape") setDrawer(false);
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [drawer]);
  return (
    <div className="min-h-dvh bg-[#111116] text-zinc-100">
      <header className="sticky top-0 z-30 bg-[#15151b] border-b border-white/10">
        <div className="flex items-center gap-3 md:gap-6 px-4 md:px-6 h-16 max-w-[1500px] mx-auto">
          <button
            className="lg:hidden"
            onClick={() => setDrawer(true)}
            aria-label={t("Account menu")}
            aria-expanded={drawer}
          >
            <Menu size={20} />
          </button>
          <Logo size="sm" />
          <Link
            className="hidden md:flex gap-1 items-center text-sm text-zinc-400 hover:text-white"
            to="/marketplace"
          >
            {t("Marketplace")}
            <ArrowUpRight size={15} />
          </Link>
          <div className="max-w-sm hidden lg:flex flex-1">
            <SmartSearch />
          </div>
          <div className="ms-auto flex gap-2 items-center">
            <LanguageSelector />
            <div className="hidden sm:block">
              <CurrencySelector />
            </div>
            <ThemeToggle />
            <Link
              className="relative p-2 text-zinc-300 hover:text-white"
              aria-label={
                unreadNotifications > 0
                  ? `${t("Notifications")} (${unreadNotifications})`
                  : t("Notifications")
              }
              to="/dashboard/notifications"
            >
              <Bell size={18} />
              {unreadNotifications > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-400 text-[#141319] text-[10px] font-bold flex items-center justify-center leading-none">
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              )}
            </Link>
            {merchant && (
              <Link
                className="flex gap-1.5 items-center text-xs font-semibold rounded-lg p-2 sm:px-3 bg-amber-400 text-black hover:bg-amber-300"
                to="/sell"
                aria-label={t("Create listing")}
              >
                <Plus size={16} />
                <span className="hidden sm:block">{t("Create listing")}</span>
              </Link>
            )}
          </div>
        </div>
      </header>
      <div className="flex max-w-[1500px] mx-auto">
        {drawer && (
          <button
            aria-label="Close"
            className="fixed inset-0 bg-black/60 z-40 lg:hidden"
            onClick={() => setDrawer(false)}
          />
        )}
        <aside
          className={
            "fixed lg:sticky start-0 top-0 lg:top-16 w-56 h-dvh lg:h-[calc(100dvh-4rem)] overflow-y-auto z-50 lg:z-10 bg-[#15151b] lg:bg-transparent border-e border-white/10 p-3 flex-col " +
            (drawer ? "flex" : "hidden lg:flex")
          }
        >
          <div className="flex items-center gap-2.5 px-2 pt-2 pb-5">
            <div className="rounded-full bg-amber-300/10 text-amber-300 font-semibold size-9 grid place-items-center overflow-hidden shrink-0">
              {profile?.avatar_url ? (
                <img className="size-full object-cover" alt="" src={profile.avatar_url} />
              ) : (
                profile?.username?.[0]?.toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">{profile?.username}</p>
              <p className="text-xs text-zinc-400">{t(account)}</p>
            </div>
            <button
              className="ms-auto lg:hidden"
              aria-label="Close"
              onClick={() => setDrawer(false)}
            >
              <X size={18} />
            </button>
          </div>
          <nav aria-label={t("Account menu")} className="divide-y divide-white/10">
            {groups.map((group) => (
              <div key={group[0][0]} className="py-2 first:pt-0">
                {group.map(([label, to, Icon]) => (
                  <NavLink
                    key={to}
                    end
                    to={resolve(to)}
                    onClick={() => setDrawer(false)}
                    className={({ isActive }) =>
                      "flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition-colors " +
                      (isActive
                        ? "bg-amber-300/10 text-amber-300"
                        : "text-zinc-400 hover:text-white hover:bg-white/5")
                    }
                  >
                    <Icon size={17} />
                    {t(label)}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="mt-auto text-[13px] text-zinc-400 pt-3 border-t border-white/10">
            <Link to="/safety" className="flex gap-3 p-2.5 hover:text-white">
              <ShieldCheck size={17} />
              {t("Security")}
            </Link>
            <Link to={target} className="flex gap-3 p-2.5 hover:text-white">
              <Store size={17} />
              {t(
                merchant
                  ? "Buyer"
                  : profile?.is_seller_verified
                    ? "Seller"
                    : "Start selling",
              )}
              <ArrowUpRight size={15} />
            </Link>
            <button
              className="flex items-center gap-3 p-2.5 hover:text-white"
              onClick={async () => {
                if (await signOut()) navigate("/");
              }}
            >
              <LogOut size={17} />
              {t("Log out")}
            </button>
          </div>
        </aside>
        <main className="workspace flex-1 min-w-0 px-4 py-6 sm:p-7 lg:px-9">
          <div className="lg:hidden mb-4">
            <SmartSearch />
          </div>
          <nav className="lg:hidden flex gap-5 text-sm border-b border-white/10 overflow-x-auto whitespace-nowrap mb-5">
            {[...groups[0].slice(0, 3), groups[1][0], groups[2][0]].map(([key, url]) => (
              <Link
                key={key}
                className={
                  "pb-3 " +
                  (pathname === resolve(url)
                    ? "text-amber-300 border-b-2 border-amber-300"
                    : "text-zinc-400")
                }
                to={resolve(url)}
              >
                {t(key)}
              </Link>
            ))}
          </nav>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
