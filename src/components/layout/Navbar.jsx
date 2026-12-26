import { Gamepad2 } from "lucide-react";
import { useT } from "../../stores/useLanguageStore";
import { useState, useEffect, useRef } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  HiOutlineMenu,
  HiOutlineHeart,
  HiOutlineX,
  HiOutlineMail,
  HiOutlineBell,
  HiOutlineSearch,
  HiOutlineChevronDown,
  HiOutlineChevronRight,
} from "react-icons/hi";
import useSavedStore from "../../stores/useSavedStore";
import useAuthStore from "../../stores/useAuthStore";
import useNotificationStore from "../../stores/useNotificationStore";
import useCurrencyStore from "../../stores/useCurrencyStore";
import useNavbarStore from "../../stores/useNavbarStore";
import Logo from "../shared/Logo";
import SmartSearch from "../search/SmartSearch";
import UserMenu from "../ui/UserMenu";
import CurrencySelector from "../ui/CurrencySelector";
import LanguageSelector from "../ui/LanguageSelector";
import ThemeToggle from "../ui/ThemeToggle";
import Button from "../ui/Button";

const mainCategories = [
  { label: "Accounts", key: "account" },
  { label: "Top-ups", key: "topup" },
  { label: "Boosting", key: "boosting" },
  { label: "Currency", key: "currency" },
  { label: "Items", key: "items" },
];

export default function Navbar() {
  const t = useT();
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [activeDropdown, setActiveDropdown] = useState(null);
  const [dropdownSearch, setDropdownSearch] = useState("");
  const savedCount = useSavedStore((state) => state.ids.length);
  const unreadNotifications = useNotificationStore((state) => state.unreadCount);
  const { user } = useAuthStore();
  const location = useLocation();
  const { formatPrice } = useCurrencyStore();
  const navigate = useNavigate();
  const dropdownRef = useRef(null);

  const { initialize, getCategoriesByType, getTrendingByType } = useNavbarStore();

  useEffect(() => {
    initialize();
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [initialize]);

  useEffect(() => {
    if (!isMobileOpen && !activeDropdown) return;
    const close = (event) => {
      if (event.key !== "Escape") return;
      setIsMobileOpen(false);
      setActiveDropdown(null);
      setDropdownSearch("");
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [isMobileOpen, activeDropdown]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setActiveDropdown(null);
        setDropdownSearch("");
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleCategoryTabClick = (key) => {
    if (activeDropdown === key) {
      setActiveDropdown(null);
      setDropdownSearch("");
    } else {
      setActiveDropdown(key);
      setDropdownSearch("");
    }
  };

  // Navigates directly into the unified marketplace with exact query parameters
  const handleCategorySelect = (categorySlug, gameSlug, typeKey) => {
    setActiveDropdown(null);
    setDropdownSearch("");
    const params = new URLSearchParams();
    if (gameSlug) params.set("game", gameSlug);
    if (typeKey) params.set("type", typeKey);
    if (categorySlug) params.set("category", categorySlug);
    navigate(`/marketplace?${params.toString()}`);
  };

  const handleAllCategoryTypeClick = (key) => {
    setActiveDropdown(null);
    setDropdownSearch("");
    navigate(`/marketplace?type=${key}`);
  };

  const handleListingClick = (listingId) => {
    setActiveDropdown(null);
    setDropdownSearch("");
    navigate(`/listing/${listingId}`);
  };

  // Filter categories and games inside dropdown based on user typing
  const rawCategories = activeDropdown ? getCategoriesByType(activeDropdown) : [];
  const filteredCategories = rawCategories.filter((cat) => {
    if (!dropdownSearch.trim()) return true;
    const q = dropdownSearch.toLowerCase();
    return cat.name?.toLowerCase().includes(q) || cat.game?.name?.toLowerCase().includes(q);
  });

  const filteredTrending = activeDropdown ? getTrendingByType(activeDropdown) : [];

  return (
    <>
      <nav
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500 ${
          isScrolled
            ? "bg-arcane-dark/95 backdrop-blur-xl border-b border-arcane-border shadow-lg"
            : "bg-arcane-dark/80 backdrop-blur-sm"
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {/* Top Row */}
          <div className="flex items-center justify-between h-16 gap-1 sm:gap-4">
            <Logo size="sm" />
            <div className="hidden lg:flex flex-1 max-w-[540px] mx-2">
              <SmartSearch />
            </div>
            <div className="flex items-center gap-0.5 sm:gap-2">
              <div className="hidden sm:block">
                <LanguageSelector />
              </div>
              <CurrencySelector />
              <ThemeToggle />
              <Link
                to="/saved"
                aria-label={"Saved listings (" + savedCount + ")"}
                title="Saved listings"
                className="hidden sm:flex gap-1 items-center p-2 text-sm hover:text-rose-300"
              >
                <HiOutlineHeart size={21} />
                {savedCount || ""}
              </Link>
              {user ? (
                <>
                  <Link
                    aria-label="Messages"
                    to="/dashboard/messages"
                    className="relative p-2 text-white transition-colors hidden sm:block"
                  >
                    <HiOutlineMail className="w-5 h-5" />
                  </Link>
                  <Link
                    aria-label={
                      unreadNotifications > 0
                        ? `Notifications (${unreadNotifications} unread)`
                        : "Notifications"
                    }
                    to="/dashboard/notifications"
                    className="relative p-2 text-white transition-colors hidden sm:block"
                  >
                    <HiOutlineBell className="w-5 h-5" />
                    {unreadNotifications > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-[#141319] text-[10px] font-bold flex items-center justify-center leading-none">
                        {unreadNotifications > 99 ? "99+" : unreadNotifications}
                      </span>
                    )}
                  </Link>
                  <div className="hover:cursor-pointer">
                    <UserMenu />
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-2">
                  <Link
                    to="/login"
                    className="px-2 py-2 text-xs sm:text-sm whitespace-nowrap hover:text-amber-300"
                  >
                    {t("Sign in")}
                  </Link>
                  <Link to="/register" className="hidden sm:block">
                    <Button variant="primary" size="sm">
                      {t("Register")}
                    </Button>
                  </Link>
                </div>
              )}
              <button
                aria-label="Open navigation"
                aria-expanded={isMobileOpen}
                onClick={() => setIsMobileOpen(!isMobileOpen)}
                className="lg:hidden p-2 text-white"
              >
                {isMobileOpen ? (
                  <HiOutlineX className="w-6 h-6" />
                ) : (
                  <HiOutlineMenu className="w-6 h-6" />
                )}
              </button>
            </div>
          </div>

          {/* Category Tabs with Style Mega Dropdowns */}
          <div
            className="relative hidden lg:flex items-center gap-1 pb-2"
            ref={dropdownRef}
          >
            <Link
              to="/marketplace"
              className="px-3 py-2 text-sm font-semibold text-amber-300 rounded-xl hover:bg-white/5"
              aria-current={location.pathname === "/marketplace" ? "page" : undefined}
            >
              {t("Marketplace")}
            </Link>
            {mainCategories.map((cat) => (
              <div key={cat.key}>
                <button
                  onClick={() => handleCategoryTabClick(cat.key)}
                  className={`flex items-center gap-1 px-4 py-2 rounded-xl text-sm font-medium transition-all text-white ${
                    activeDropdown === cat.key
                      ? "bg-arcane-surface"
                      : "hover:bg-arcane-surface/50"
                  }`}
                >
                  {t(cat.label)}
                  <HiOutlineChevronDown
                    className={`w-4 h-4 transition-transform duration-200 ${
                      activeDropdown === cat.key ? "rotate-180" : ""
                    }`}
                  />
                </button>

                <AnimatePresence>
                  {activeDropdown === cat.key && (
                    <motion.div
                      initial={{ opacity: 0, y: -10, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -10, scale: 0.95 }}
                      transition={{ duration: 0.1 }}
                      className="absolute top-full left-0 mt-1 w-[620px] bg-arcane-elevated border border-arcane-border rounded-2xl shadow-2xl z-40 overflow-hidden"
                    >
                      {/* Search Bar inside Category Tab */}
                      <div className="p-3 border-b border-arcane-border bg-[#18171E]">
                        <div className="relative">
                          <HiOutlineSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-muted" />
                          <input
                            type="text"
                            value={dropdownSearch}
                            onChange={(e) => setDropdownSearch(e.target.value)}
                            placeholder={`Search ${cat.label} by game or item...`}
                            className="w-full bg-[#141319] border border-[#2A2932] rounded-xl py-2 pl-9 pr-3 text-xs text-white placeholder:text-gray-500 outline-none focus:border-arcane-gold/50 transition-all"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-5 gap-0">
                        {/* Left: Filtered Categories & Games */}
                        <div className="col-span-3 p-4 border-r border-arcane-border max-h-80 overflow-y-auto">
                          <p className="text-xs text-text-muted uppercase tracking-wider mb-2 px-2 font-semibold">
                            {dropdownSearch ? "Matching Offers" : `Popular in ${cat.label}`}
                          </p>
                          <div className="space-y-1">
                            {filteredCategories.length > 0 ? (
                              filteredCategories.slice(0, 8).map((category) => (
                                <button
                                  key={category.id}
                                  onClick={() =>
                                    handleCategorySelect(
                                      category.slug,
                                      category.game?.slug,
                                      cat.key,
                                    )
                                  }
                                  className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm text-white hover:bg-arcane-surface transition-all group text-left"
                                >
                                  <div className="w-7 h-7 rounded-lg bg-arcane-surface flex items-center justify-center overflow-hidden flex-shrink-0">
                                    {category.game?.icon ? (
                                      <img
                                        src={category.game.icon}
                                        alt=""
                                        className="w-5 h-5 object-contain"
                                      />
                                    ) : (
                                      <span className="text-xs font-bold text-arcane-purple">
                                        {category.name.charAt(0)}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <span className="truncate group-hover:text-arcane-gold-light transition-colors block text-xs font-medium">
                                      {category.name}
                                    </span>
                                    <span className="text-[11px] text-text-muted block truncate">
                                      {category.game?.name}
                                    </span>
                                  </div>
                                </button>
                              ))
                            ) : (
                              <p className="text-xs text-text-muted px-3 py-4 text-center">
                                No {t(cat.label)} matching "{dropdownSearch}"
                              </p>
                            )}
                          </div>
                          <button
                            onClick={() => handleAllCategoryTypeClick(cat.key)}
                            className="flex items-center gap-1 mt-3 px-3 py-1.5 text-xs text-arcane-purple hover:text-arcane-gold-light transition-colors font-semibold"
                          >
                            Browse All {t(cat.label)}{" "}
                            <HiOutlineChevronRight className="w-3 h-3" />
                          </button>
                        </div>

                        {/* Right: Trending Listings */}
                        <div className="col-span-2 p-4 bg-[#141319]/50 max-h-80 overflow-y-auto">
                          <p className="text-xs text-text-muted uppercase tracking-wider mb-3 px-2 font-semibold">
                            Trending
                          </p>
                          <div className="space-y-2">
                            {filteredTrending.length > 0 ? (
                              filteredTrending.slice(0, 3).map((listing) => (
                                <button
                                  key={listing.id}
                                  onClick={() => handleListingClick(listing.id)}
                                  className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-arcane-surface transition-all group text-left border border-transparent hover:border-arcane-border"
                                >
                                  <div className="w-10 h-10 rounded-lg bg-arcane-surface overflow-hidden flex-shrink-0">
                                    {listing.images?.[0]?.url ? (
                                      <img
                                        src={listing.images[0].url}
                                        alt=""
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <div className="w-full h-full flex items-center justify-center text-sm">
                                        <Gamepad2 size={18} />
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <p className="text-xs text-white truncate group-hover:text-arcane-gold-light transition-colors">
                                      {listing.title}
                                    </p>
                                    <span className="text-xs font-bold text-arcane-gold block mt-0.5">
                                      {formatPrice(listing.price)}
                                    </span>
                                  </div>
                                </button>
                              ))
                            ) : (
                              <p className="text-xs text-text-muted px-2 py-4 text-center">
                                No trending items
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
            <Link
              to="/help"
              className="ms-auto px-2 text-sm text-zinc-300 hover:text-amber-300"
            >
              {t("Help center")}
            </Link>
            <Link to="/become-seller" className="py-2 px-2 text-sm hover:text-amber-300">
              {t("Start selling")}
            </Link>
          </div>

          {/* Mobile Search */}
          <div className="lg:hidden pb-3">
            <SmartSearch />
          </div>
        </div>
      </nav>

      {/* Mobile Menu */}
      <AnimatePresence>
        {isMobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 lg:hidden"
            />
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              className="fixed top-0 right-0 bottom-0 w-full max-w-sm bg-arcane-elevated border-l border-arcane-border z-50 lg:hidden overflow-y-auto"
            >
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <button
                    className="p-3"
                    aria-label="Close navigation"
                    onClick={() => setIsMobileOpen(false)}
                  >
                    <HiOutlineX size={22} />
                  </button>
                  <div className="flex items-center gap-1">
                    <ThemeToggle />
                    <LanguageSelector />
                  </div>
                </div>
                <Link
                  className="block p-3 font-bold text-amber-300"
                  to="/marketplace"
                  onClick={() => setIsMobileOpen(false)}
                >
                  {t("Explore marketplace")}
                </Link>
                <Link
                  className="block p-3"
                  to="/become-seller"
                  onClick={() => setIsMobileOpen(false)}
                >
                  {t("Start selling")}
                </Link>
                <Link className="block p-3" to="/saved">
                  Saved listings ({savedCount})
                </Link>
                <Link className="block p-3" to="/help">
                  {t("Help center")}
                </Link>
                <p className="text-xs text-text-muted uppercase tracking-wider px-2">
                  Categories
                </p>
                {mainCategories.map((cat) => (
                  <button
                    key={t(cat.label)}
                    onClick={() => {
                      setIsMobileOpen(false);
                      navigate(`/marketplace?type=${cat.key}`);
                    }}
                    className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-white hover:bg-arcane-surface text-base font-medium text-left"
                  >
                    {t(cat.label)}
                  </button>
                ))}
                <div className="border-t border-arcane-border pt-4">
                  {user ? (
                    <div className="space-y-2">
                      <Link className="block px-4 py-3" to="/dashboard/messages">
                        Messages
                      </Link>
                      <Link
                        className="flex items-center justify-between px-4 py-3"
                        to="/dashboard/notifications"
                        onClick={() => setIsMobileOpen(false)}
                      >
                        <span>Notifications</span>
                        {unreadNotifications > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-400 text-[#141319] text-xs font-bold">
                            {unreadNotifications}
                          </span>
                        )}
                      </Link>
                      <button
                        onClick={() => {
                          setIsMobileOpen(false);
                          navigate("/dashboard");
                        }}
                        className="w-full px-4 py-3 rounded-xl text-white hover:bg-arcane-surface text-left"
                      >
                        Dashboard
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <Link
                        to="/login"
                        onClick={() => setIsMobileOpen(false)}
                        className="block"
                      >
                        <Button variant="ghost" className="w-full">
                          {t("Sign in")}
                        </Button>
                      </Link>
                      <Link
                        to="/register"
                        onClick={() => setIsMobileOpen(false)}
                        className="block"
                      >
                        <Button variant="primary" className="w-full">
                          {t("Register")}
                        </Button>
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
