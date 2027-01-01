import { useEffect, lazy, Suspense } from "react";
import { Routes, Route, Navigate, Link, useLocation } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import useAuthStore from "./stores/useAuthStore";
import useNotificationStore from "./stores/useNotificationStore";
import useWalletStore from "./stores/useWalletStore";
import useThemeStore from "./stores/useThemeStore";
import { supabase } from "./lib/supabase";
import Layout from "./components/layout/Layout";
import ProtectedRoute from "./components/auth/ProtectedRoute";
import Spinner from "./components/ui/Spinner";
const SessionChallenge = lazy(() => import("./components/auth/SessionChallenge"));
const BeforeSelling = lazy(() => import("./pages/verify/BeforeSelling"));
const SellerDetails = lazy(() => import("./pages/verify/SellerDetails"));
const HelpCenter = lazy(() => import("./pages/help/HelpCenter"));
const ArticleDetail = lazy(() => import("./pages/help/ArticleDetail"));
const CategoryPage = lazy(() => import("./pages/help/CategoryPage"));
const VerifyEmail = lazy(() => import("./pages/VerifyEmail"));
import RouteBoundary from "./components/ui/RouteBoundary";
const SellerDashboardLayout = lazy(
  () => import("./components/dashboard/SellerDashboardLayout"),
);
const SellerOverview = lazy(() => import("./pages/seller/SellerOverview"));
const ListingsManagement = lazy(() => import("./pages/seller/ListingsManagement"));
const SellerOrders = lazy(() => import("./pages/seller/SellerOrders"));
const Revenue = lazy(() => import("./pages/seller/Revenue"));
const Analytics = lazy(() => import("./pages/seller/Analytics"));
const SellerProfilePage = lazy(() => import("./pages/seller/SellerProfile"));
const SellerSettings = lazy(() => import("./pages/seller/SellerSettings"));
import SupportAgent from "./components/support/SupportAgent";

import Home from "./pages/Home";
// Sign-in is also the landing page for expired sessions and protected deep links.
import Login from "./pages/Login";
const Register = lazy(() => import("./pages/Register"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const AuthCallback = lazy(() => import("./pages/AuthCallback"));
const BecomeSeller = lazy(() => import("./pages/BecomeSeller"));
const Safety = lazy(() => import("./pages/Safety"));
const SafetyReview = lazy(() => import("./pages/SafetyReview"));
const Saved = lazy(() => import("./pages/Saved"));
const Marketplace = lazy(() => import("./pages/Marketplace"));
const GameMarketplace = lazy(() => import("./pages/games/GameMarketplace"));
const SellAccount = lazy(() => import("./pages/sell/SellAccount"));
const ListingDetail = lazy(() => import("./pages/ListingDetail"));
const PublicSellerProfile = lazy(() => import("./pages/PublicSellerProfile"));
const Checkout = lazy(() => import("./pages/Checkout"));
const PaymentSuccess = lazy(() => import("./pages/payment/PaymentSuccess"));
const PaymentFailed = lazy(() => import("./pages/payment/PaymentFailed"));
const PaymentCancel = lazy(() => import("./pages/payment/PaymentCancel"));

const DashboardLayout = lazy(() => import("./components/dashboard/DashboardLayout"));
const Orders = lazy(() => import("./pages/dashboard/Orders"));
const Offers = lazy(() => import("./pages/dashboard/Offers"));
const Boosting = lazy(() => import("./pages/dashboard/Boosting"));
const Messages = lazy(() => import("./pages/dashboard/Messages"));
const Notifications = lazy(() => import("./pages/dashboard/Notifications"));
const ProfileSettings = lazy(() => import("./pages/dashboard/ProfileSettings"));
const Wallet = lazy(() => import("./pages/dashboard/Wallet"));
const Loyalty = lazy(() => import("./pages/dashboard/Loyalty"));
const Feedback = lazy(() => import("./pages/dashboard/Feedback"));
const Support = lazy(() => import("./pages/dashboard/Support"));

const AdminLayout = lazy(() => import("./components/admin/AdminLayout"));
const AdminOverview = lazy(() => import("./pages/admin/AdminOverview"));
const AdminBuyers = lazy(() => import("./pages/admin/AdminBuyers"));
const AdminSellers = lazy(() => import("./pages/admin/AdminSellers"));
const AdminListings = lazy(() => import("./pages/admin/AdminListings"));
const AdminGames = lazy(() => import("./pages/admin/AdminGames"));
const AdminOrders = lazy(() => import("./pages/admin/AdminOrders"));
const AdminPayments = lazy(() => import("./pages/admin/AdminPayments"));
const AdminWallets = lazy(() => import("./pages/admin/AdminWallets"));
const AdminPayouts = lazy(() => import("./pages/admin/AdminPayouts"));
const AdminDisputes = lazy(() => import("./pages/admin/AdminDisputes"));
const AdminTrustSafety = lazy(() => import("./pages/admin/AdminTrustSafety"));
const AdminSupport = lazy(() => import("./pages/admin/AdminSupport"));
const AdminReviews = lazy(() => import("./pages/admin/AdminReviews"));
const AdminRevenue = lazy(() => import("./pages/admin/AdminRevenue"));
const AdminMarketing = lazy(() => import("./pages/admin/AdminMarketing"));
const AdminContent = lazy(() => import("./pages/admin/AdminContent"));
const AdminInternational = lazy(() => import("./pages/admin/AdminInternational"));
const AdminNotifications = lazy(() => import("./pages/admin/AdminNotifications"));
const AdminStaff = lazy(() => import("./pages/admin/AdminStaff"));
const AdminSystemAudit = lazy(() => import("./pages/admin/AdminSystemAudit"));

const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center bg-arcane-dark">
    <Spinner size="lg" />
  </div>
);

function App() {
  const { user, session, assurance, restoring, restoreDelayed } = useAuthStore();
  const initialize = useAuthStore((state) => state.initialize);
  const theme = useThemeStore((s) => s.theme);
  const subscribeToNotifications = useNotificationStore((s) => s.subscribeToNotifications);
  const unsubscribeFromNotifications = useNotificationStore(
    (s) => s.unsubscribeFromNotifications,
  );
  const subscribeToWallet = useWalletStore((s) => s.subscribeToWallet);
  const unsubscribeFromWallet = useWalletStore((s) => s.unsubscribeFromWallet);
  const location = useLocation();
  useEffect(() => initialize(), [initialize]);
  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0, behavior: "instant" });
  }, [location.pathname, location.hash]);

  // Keep live notifications & wallet balance active across EVERY page for verified signed-in sessions.
  const notificationsReady = Boolean(
    user?.id && assurance && !assurance.required && !assurance.error,
  );
  useEffect(() => {
    if (session?.access_token && typeof supabase.realtime?.setAuth === "function") {
      supabase.realtime.setAuth(session.access_token);
    }
  }, [session?.access_token]);

  useEffect(() => {
    if (!notificationsReady) {
      unsubscribeFromNotifications();
      unsubscribeFromWallet();
      return;
    }
    subscribeToNotifications(user.id);
    subscribeToWallet(user.id);
  }, [
    notificationsReady,
    user?.id,
    subscribeToNotifications,
    unsubscribeFromNotifications,
    subscribeToWallet,
    unsubscribeFromWallet,
  ]);

  return (
    <>
      <Toaster
        position="top-right"
        toastOptions={{
          style:
            theme === "light"
              ? {
                  background: "#ffffff",
                  color: "#0f172a",
                  border: "1px solid #e2e8f0",
                  boxShadow:
                    "0 12px 28px -6px rgba(15, 23, 42, 0.12), 0 4px 10px -4px rgba(15, 23, 42, 0.05)",
                }
              : {
                  background: "#1E1D24",
                  color: "#fff",
                  border: "1px solid #2A2932",
                },
        }}
      />
      {restoring && !user ? (
        restoreDelayed ? (
          <main role="status" className="min-h-screen grid place-content-center gap-4 text-center px-6">
            <h1 className="text-xl font-semibold">Reconnecting to your account</h1>
            <p>We'll keep trying. Check your connection or try again now.</p>
            <button className="btn-gold" onClick={() => window.location.reload()}>Try again</button>
          </main>
        ) : <PageLoader />
      ) : user && (!assurance || assurance.required || assurance.error) ? (
        <Suspense fallback={<PageLoader />}>
          {!assurance ? <PageLoader /> : <SessionChallenge key={user.id} />}
        </Suspense>
      ) : (
        <>
          {/* Support Agent */}
          {!/^\/(admin|(seller-)?dashboard)(\/|$)/.test(location.pathname) && <SupportAgent />}
          <RouteBoundary
            key={location.pathname + (location.pathname === "/sell" ? location.search : "")}
          >
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Public Routes */}
                <Route element={<Layout />}>
                  <Route path="/" element={<Home />} />
                  <Route path="/auth/callback" element={<AuthCallback />} />
                  <Route path="/become-seller" element={<BecomeSeller />} />
                  <Route path="/listing/:id" element={<ListingDetail />} />
                  <Route path="/seller/:username" element={<PublicSellerProfile />} />
                  <Route
                    path="/checkout/:listingId"
                    element={
                      <ProtectedRoute>
                        <Checkout />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/payment/success"
                    element={
                      <ProtectedRoute>
                        <PaymentSuccess />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/payment/failed"
                    element={
                      <ProtectedRoute>
                        <PaymentFailed />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/payment/cancel"
                    element={
                      <ProtectedRoute>
                        <PaymentCancel />
                      </ProtectedRoute>
                    }
                  />
                  <Route
                    path="/verify/before-selling"
                    element={
                      <ProtectedRoute>
                        <BeforeSelling />
                      </ProtectedRoute>
                    }
                  />

                  <Route
                    path="/verify/seller-details"
                    element={
                      <ProtectedRoute>
                        <SellerDetails />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/safety" element={<Safety />} />
                  <Route
                    path="/safety/review"
                    element={
                      <ProtectedRoute allowedRoles={["admin"]}>
                        <SafetyReview />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/saved" element={<Saved />} />
                  <Route path="/marketplace" element={<Marketplace />} />
                  <Route path="/marketplace/game/:gameSlug" element={<GameMarketplace />} />
                </Route>

                {/* Sell Account Route */}
                <Route
                  path="/sell"
                  element={
                    <ProtectedRoute
                      allowedRoles={["seller", "admin"]}
                      requireSellerVerification
                    >
                      <SellAccount />
                    </ProtectedRoute>
                  }
                />

                {/* No Layout */}
                <Route path="/help" element={<HelpCenter />} />
                <Route
                  path="/refund"
                  element={<Navigate replace to="/help/article/refund-return-policy" />}
                />
                <Route path="/help/articles" element={<HelpCenter />} />
                <Route path="/help/:slug" element={<HelpCenter />} />
                <Route path="/help/category/:category" element={<CategoryPage />} />
                <Route path="/help/article/:slug" element={<ArticleDetail />} />
                <Route path="/login" element={<Login />} />
                <Route path="/register" element={<Register />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/verify-email" element={<VerifyEmail />} />
                <Route path="/reset-password" element={<ResetPassword />} />

                {/* Seller Dashboard Routes */}
                <Route
                  path="/seller-dashboard"
                  element={
                    <ProtectedRoute
                      allowedRoles={["seller", "admin"]}
                      requireSellerVerification
                    >
                      <SellerDashboardLayout />
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<SellerOverview />} />
                  <Route path="listings" element={<ListingsManagement />} />
                  <Route path="orders" element={<SellerOrders />} />
                  <Route path="revenue" element={<Revenue />} />
                  <Route path="analytics" element={<Analytics />} />
                  <Route path="messages" element={<Messages />} />
                  <Route path="profile" element={<SellerProfilePage />} />
                  <Route path="settings" element={<SellerSettings />} />
                </Route>

                {/* Dedicated Enterprise Admin Console */}
                <Route
                  path="/admin"
                  element={
                    <ProtectedRoute allowedRoles={["admin"]}>
                      <AdminLayout />
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<AdminOverview />} />
                  <Route path="buyers" element={<AdminBuyers />} />
                  <Route path="sellers" element={<AdminSellers />} />
                  <Route path="listings" element={<AdminListings />} />
                  <Route path="games" element={<AdminGames />} />
                  <Route path="orders" element={<AdminOrders />} />
                  <Route path="payments" element={<AdminPayments />} />
                  <Route path="wallets" element={<AdminWallets />} />
                  <Route path="payouts" element={<AdminPayouts />} />
                  <Route path="disputes" element={<AdminDisputes />} />
                  <Route path="trust" element={<AdminTrustSafety />} />
                  <Route path="support" element={<AdminSupport />} />
                  <Route path="reviews" element={<AdminReviews />} />
                  <Route path="revenue" element={<AdminRevenue />} />
                  <Route path="marketing" element={<AdminMarketing />} />
                  <Route path="content" element={<AdminContent />} />
                  <Route path="international" element={<AdminInternational />} />
                  <Route path="notifications" element={<AdminNotifications />} />
                  <Route path="staff" element={<AdminStaff />} />
                  <Route path="system" element={<AdminSystemAudit />} />
                </Route>

                {/* Buyer dashboard */}
                <Route
                  path="/dashboard"
                  element={
                    <ProtectedRoute>
                      <DashboardLayout />
                    </ProtectedRoute>
                  }
                >
                  <Route index element={<Navigate to="orders" replace />} />
                  <Route path="orders" element={<Orders />} />
                  <Route path="offers" element={<Offers />} />
                  <Route path="boosting" element={<Boosting />} />
                  <Route path="messages" element={<Messages />} />
                  <Route path="notifications" element={<Notifications />} />
                  <Route path="settings" element={<ProfileSettings />} />
                  <Route path="wallet" element={<Wallet />} />
                  <Route path="loyalty" element={<Loyalty />} />
                  <Route path="feedback" element={<Feedback />} />
                  <Route path="support" element={<Support />} />
                </Route>
                <Route
                  path="*"
                  element={
                    <main className="min-h-screen grid place-content-center text-center px-6 gap-5">
                      <h1 className="font-display text-3xl font-bold">Page not found</h1>
                      <Link className="btn-gold" to="/marketplace">
                        Browse marketplace
                      </Link>
                    </main>
                  }
                />
              </Routes>
            </Suspense>
          </RouteBoundary>
        </>
      )}
    </>
  );
}

export default App;
