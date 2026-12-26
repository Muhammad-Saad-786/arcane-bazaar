import { useCallback, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Activity,
  ArrowUpRight,
  Bell,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileText,
  Gamepad2,
  Globe,
  Headphones,
  LayoutDashboard,
  Megaphone,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Percent,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Sun,
  UserCog,
  Users,
  Wallet,
  Banknote,
  X,
} from "lucide-react";
import useAuthStore from "../../stores/useAuthStore";
import { adminGet, fmtUsd } from "../../lib/adminApi";
import { supabase } from "../../lib/supabase";
import RouteBoundary from "../ui/RouteBoundary";
import "../../pages/admin/admin.css";

const NAV_GROUPS = [
  {
    label: "Overview",
    items: [{ to: "/admin", end: true, module: "overview", label: "Overview", icon: LayoutDashboard }],
  },
  {
    label: "Marketplace",
    items: [
      { to: "/admin/orders", module: "orders", label: "Orders", icon: ShoppingBag },
      { to: "/admin/listings", module: "listings", label: "Listings", icon: Package },
      { to: "/admin/games", module: "games", label: "Games & Categories", icon: Gamepad2 },
      { to: "/admin/reviews", module: "reviews", label: "Reviews", icon: Star },
    ],
  },
  {
    label: "Users",
    items: [
      { to: "/admin/buyers", module: "buyers", label: "Buyers", icon: Users },
      { to: "/admin/sellers", module: "sellers", label: "Sellers & KYC", icon: Store },
    ],
  },
  {
    label: "Finance",
    items: [
      { to: "/admin/payments", module: "payments", label: "Payments & Stripe", icon: CreditCard },
      { to: "/admin/wallets", module: "wallets", label: "Wallets & Escrow", icon: Wallet },
      { to: "/admin/payouts", module: "payouts", label: "Payouts", icon: Banknote },
      { to: "/admin/revenue", module: "revenue", label: "Revenue & Fees", icon: Percent },
    ],
  },
  {
    label: "Risk & Support",
    items: [
      { to: "/admin/disputes", module: "disputes", label: "Disputes", icon: Scale },
      { to: "/admin/trust", module: "trust", label: "Trust & Fraud", icon: ShieldAlert },
      { to: "/admin/support", module: "support", label: "Support Center", icon: Headphones },
    ],
  },
  {
    label: "Growth & Config",
    items: [
      { to: "/admin/marketing", module: "marketing", label: "Marketing", icon: Megaphone },
      { to: "/admin/content", module: "content", label: "Content & CMS", icon: FileText },
      { to: "/admin/international", module: "international", label: "International", icon: Globe },
      { to: "/admin/notifications", module: "notifications", label: "Notifications", icon: Bell },
      { to: "/admin/staff", module: "staff", label: "Staff & Access", icon: UserCog },
      { to: "/admin/system", module: "system", label: "System & Audit", icon: Activity },
    ],
  },
];

function GlobalSearchModal({ open, onClose }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState({ users: [], orders: [], listings: [], transactions: [] });
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const term = query.trim();
    if (term.length < 2) return;
    const timer = setTimeout(() => {
      setLoading(true);
      adminGet("search", { q: term })
        .then((res) => setResults(res))
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 200);
    return () => clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  const go = (path) => {
    onClose();
    setQuery("");
    navigate(path);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4 bg-black/60">
      <button type="button" className="fixed inset-0" aria-label="Close search" onClick={onClose} />
      <div
        className="adm-card relative z-10 w-full max-w-xl overflow-hidden shadow-2xl"
        style={{ background: "var(--adm-surface)" }}
      >
        <div
          className="px-4 py-3 flex items-center gap-2.5"
          style={{ borderBottom: "1px solid var(--adm-border)" }}
        >
          <Search size={16} style={{ color: "var(--adm-text-3)" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search buyers, sellers, order IDs, listings, Stripe sessions..."
            className="flex-1 bg-transparent outline-none text-sm"
            style={{ color: "var(--adm-text)" }}
          />
          <button type="button" onClick={onClose} className="adm-btn p-1">
            <X size={14} />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-3 space-y-4 text-xs">
          {loading ? (
            <p className="text-center py-6" style={{ color: "var(--adm-text-3)" }}>
              Searching...
            </p>
          ) : query.trim().length < 2 ? (
            <p className="text-center py-6" style={{ color: "var(--adm-text-3)" }}>
              Type at least 2 characters to search across the marketplace.
            </p>
          ) : (
            <>
              {results.users.length > 0 && (
                <div>
                  <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--adm-text-3)" }}>
                    Users
                  </p>
                  {results.users.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => go(u.verified_seller ? "/admin/sellers" : "/admin/buyers")}
                      className="w-full px-2.5 py-2 rounded-lg flex justify-between hover:bg-white/5 text-left cursor-pointer"
                    >
                      <span className="font-medium">{u.username || u.email}</span>
                      <span style={{ color: "var(--adm-text-3)" }}>{u.email}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.orders.length > 0 && (
                <div>
                  <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--adm-text-3)" }}>
                    Orders
                  </p>
                  {results.orders.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => go("/admin/orders")}
                      className="w-full px-2.5 py-2 rounded-lg flex justify-between hover:bg-white/5 text-left cursor-pointer"
                    >
                      <span className="font-mono">#{o.id.slice(0, 8)} · {o.status}</span>
                      <span className="tabular-nums">{fmtUsd(o.amount)}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.listings.length > 0 && (
                <div>
                  <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--adm-text-3)" }}>
                    Listings
                  </p>
                  {results.listings.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => go("/admin/listings")}
                      className="w-full px-2.5 py-2 rounded-lg flex justify-between hover:bg-white/5 text-left cursor-pointer"
                    >
                      <span className="truncate pr-3">{l.title}</span>
                      <span className="tabular-nums shrink-0">{fmtUsd(l.price)}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.transactions.length > 0 && (
                <div>
                  <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--adm-text-3)" }}>
                    Stripe Sessions
                  </p>
                  {results.transactions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => go("/admin/payments")}
                      className="w-full px-2.5 py-2 rounded-lg flex justify-between hover:bg-white/5 text-left cursor-pointer"
                    >
                      <span className="font-mono truncate pr-3">{s.stripe_checkout_session_id || s.id}</span>
                      <span className="tabular-nums shrink-0">{fmtUsd(s.amount_usd)} · {s.status}</span>
                    </button>
                  ))}
                </div>
              )}
              {!results.users.length &&
                !results.orders.length &&
                !results.listings.length &&
                !results.transactions.length && (
                  <p className="text-center py-6" style={{ color: "var(--adm-text-3)" }}>
                    No matches for “{query}”.
                  </p>
                )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AdminLayout() {
  const { assurance } = useAuthStore();
  const location = useLocation();
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("arcane_admin_theme") || "dark";
    } catch {
      return "dark";
    }
  });
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [staffState, setStaffState] = useState({ loading: true, actor: null, error: "" });

  const hasMfaAal2 = assurance?.level === "aal2" && assurance?.factors?.length > 0;

  useEffect(() => {
    if (!hasMfaAal2) return;
    let active = true;
    adminGet("session")
      .then((res) => {
        if (active) setStaffState({ loading: false, actor: res.actor, error: "" });
      })
      .catch((err) => {
        if (active) setStaffState({ loading: false, actor: null, error: err?.message || "Access denied." });
      });
    return () => {
      active = false;
    };
  }, [hasMfaAal2]);

  // Global keyboard shortcuts: Cmd/Ctrl+K (search), [ (collapse sidebar), R (refresh)
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if (typing) return;
      if (e.key === "[") {
        setCollapsed((v) => !v);
      } else if (e.key.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey) {
        setReloadToken((n) => n + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Real-time admin updates when orders change
  useEffect(() => {
    if (!hasMfaAal2) return;
    const channel = supabase
      .channel("admin:live-pulse")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => {
        setReloadToken((n) => n + 1);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [hasMfaAal2]);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("arcane_admin_theme", next);
    } catch {
      // Ignore storage errors
    }
  };

  const triggerReload = useCallback(() => setReloadToken((n) => n + 1), []);

  if (!hasMfaAal2) {
    return (
      <div className="admin-shell flex items-center justify-center p-6" data-theme={theme}>
        <div className="adm-card max-w-md w-full p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck size={20} style={{ color: "var(--adm-accent)" }} />
            <h1 className="text-base font-semibold">Staff Two-Factor Verification Required</h1>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: "var(--adm-text-2)" }}>
            Access to the Zaza Store Admin Console requires an enrolled TOTP authenticator and an
            active AAL2 session.
          </p>
          <div className="flex gap-2">
            <Link to="/dashboard/settings" className="adm-btn adm-btn-primary">
              Set Up Authenticator
            </Link>
            <Link to="/" className="adm-btn">
              Back to Store
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const actor = staffState.actor;
  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => !actor || actor.permissions?.[item.module]?.read !== false,
    ),
  })).filter((g) => g.items.length > 0);

  const currentLabel =
    NAV_GROUPS.flatMap((g) => g.items).find((i) =>
      i.end ? location.pathname === i.to : location.pathname.startsWith(i.to),
    )?.label || "Overview";

  return (
    <div className="admin-shell flex" data-theme={theme}>
      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 bg-black/60 z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Collapsible Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 h-dvh z-50 lg:z-20 flex flex-col transition-all duration-200 shrink-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
        style={{
          width: collapsed ? "68px" : "236px",
          background: "var(--adm-surface)",
          borderRight: "1px solid var(--adm-border)",
        }}
      >
        <div
          className="h-14 px-3.5 flex items-center justify-between gap-2 shrink-0"
          style={{ borderBottom: "1px solid var(--adm-border)" }}
        >
          {!collapsed && (
            <Link to="/admin" className="flex items-center gap-2 min-w-0">
              <ShieldCheck size={18} style={{ color: "var(--adm-accent)" }} />
              <span className="font-semibold text-sm tracking-tight truncate">
                Zaza Admin
              </span>
            </Link>
          )}
          <button
            type="button"
            className="adm-btn p-1.5 hidden lg:inline-flex"
            onClick={() => setCollapsed((v) => !v)}
            title="Toggle sidebar ([)"
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
          </button>
          <button
            type="button"
            className="adm-btn p-1.5 lg:hidden"
            onClick={() => setMobileOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {visibleGroups.map((group) => (
            <div key={group.label} className="space-y-0.5">
              {!collapsed && (
                <p
                  className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider"
                  style={{ color: "var(--adm-text-3)" }}
                >
                  {group.label}
                </p>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed ? item.label : undefined}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                        collapsed ? "justify-center" : ""
                      } ${isActive ? "adm-nav-active" : ""}`
                    }
                    style={({ isActive }) => ({
                      background: isActive ? "var(--adm-accent-soft)" : "transparent",
                      color: isActive ? "var(--adm-accent)" : "var(--adm-text-2)",
                    })}
                  >
                    <Icon size={16} className="shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div
          className="p-2.5 shrink-0"
          style={{ borderTop: "1px solid var(--adm-border)" }}
        >
          <Link
            to="/"
            className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs ${
              collapsed ? "justify-center" : ""
            }`}
            style={{ color: "var(--adm-text-2)" }}
          >
            <ArrowUpRight size={15} />
            {!collapsed && <span>Return to Storefront</span>}
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header
          className="sticky top-0 z-10 h-14 px-4 lg:px-6 flex items-center justify-between gap-3 shrink-0"
          style={{
            background: "var(--adm-surface)",
            borderBottom: "1px solid var(--adm-border)",
          }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              className="adm-btn p-1.5 lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={16} />
            </button>
            <span className="text-xs font-medium truncate" style={{ color: "var(--adm-text-2)" }}>
              Admin
            </span>
            <ChevronRight size={13} style={{ color: "var(--adm-text-3)" }} />
            <span className="text-xs font-semibold truncate">{currentLabel}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="adm-btn text-xs px-2.5 py-1.5"
              style={{ color: "var(--adm-text-2)" }}
            >
              <Search size={14} />
              <span className="hidden md:inline">Search marketplace…</span>
              <kbd
                className="hidden md:inline text-[10px] px-1.5 py-0.5 rounded"
                style={{ background: "var(--adm-elevated)", color: "var(--adm-text-3)" }}
              >
                Ctrl K
              </kbd>
            </button>

            <span
              className="hidden sm:inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-md"
              style={{ background: "var(--adm-success-soft)", color: "var(--adm-success)" }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-current" /> Live
            </span>

            <button
              type="button"
              className="adm-btn p-1.5"
              onClick={triggerReload}
              title="Refresh data (R)"
            >
              <RefreshCw size={14} />
            </button>

            <button
              type="button"
              className="adm-btn p-1.5"
              onClick={toggleTheme}
              title="Toggle light/dark theme"
            >
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>

            {actor && (
              <span
                className="hidden xl:inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg font-medium"
                style={{ background: "var(--adm-elevated)", color: "var(--adm-text-2)" }}
              >
                {actor.username || actor.email} · {actor.staffRoleLabel}
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {staffState.loading ? (
            <div className="adm-card p-10 text-center text-xs" style={{ color: "var(--adm-text-3)" }}>
              Verifying staff RBAC session...
            </div>
          ) : staffState.error ? (
            <div className="adm-card p-6 space-y-3 max-w-md mx-auto mt-10">
              <h2 className="text-sm font-semibold" style={{ color: "var(--adm-danger)" }}>
                Staff Access Denied
              </h2>
              <p className="text-xs" style={{ color: "var(--adm-text-2)" }}>
                {staffState.error}
              </p>
              <Link to="/" className="adm-btn">
                <ChevronLeft size={14} /> Return Home
              </Link>
            </div>
          ) : (
            <RouteBoundary key={location.pathname}>
              <Outlet context={{ actor, reloadToken, triggerReload }} />
            </RouteBoundary>
          )}
        </main>
      </div>

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
