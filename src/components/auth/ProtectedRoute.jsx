import { useEffect, useRef, useState } from "react";
import { verifiedSeller } from "../../lib/safety";
import { Navigate, useLocation } from "react-router-dom";
import useAuthStore from "../../stores/useAuthStore";
import Spinner from "../ui/Spinner";

export default function ProtectedRoute({
  children,
  allowedRoles = [],
  requireSellerVerification = false,
}) {
  const { user, profile, loading, initializing, checkSession, signOut } = useAuthStore();
  const location = useLocation();
  const [retrying, setRetrying] = useState(false);
  const autoRetriedForRef = useRef(null);

  useEffect(() => {
    if (!user || profile || loading || initializing) return;
    if (autoRetriedForRef.current === user.id) return;
    autoRetriedForRef.current = user.id;
    let active = true;
    setRetrying(true);
    Promise.resolve(checkSession()).finally(() => {
      if (active) setRetrying(false);
    });
    return () => {
      active = false;
    };
  }, [user, profile, loading, initializing, checkSession]);

  if (loading || initializing || retrying) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-arcane-dark">
        <Spinner size="lg" />
      </div>
    );
  }

  // User is not logged in
  if (!user) {
    return (
      <Navigate
        to="/login"
        state={{ from: location.pathname + location.search + location.hash }}
        replace
      />
    );
  }

  // Auth user exists, but profile could not be loaded
  if (!profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-arcane-dark px-4 text-center">
        <div className="glass-card p-6 sm:p-8 max-w-md w-full space-y-4">
          <h1 className="text-xl font-bold text-text-primary">Profile unavailable</h1>
          <p className="text-sm text-text-secondary">
            We could not load your account profile right now. Check your connection and try
            again.
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={async () => {
                setRetrying(true);
                try {
                  await checkSession();
                } finally {
                  setRetrying(false);
                }
              }}
              className="btn-gold text-sm py-2.5 px-5"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => signOut()}
              className="btn-ghost text-sm py-2.5 px-5"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Block banned users
  if (profile.banned) {
    return <Navigate to="/safety" replace />;
  }

  // Check allowed roles when the route requires specific roles
  if (allowedRoles.length > 0 && !allowedRoles.includes(profile.role)) {
    const isSellerRoute = allowedRoles.includes("seller");

    return <Navigate to={isSellerRoute ? "/become-seller" : "/dashboard"} replace />;
  }

  // Admin can access seller routes without seller KYC
  const isAdmin = profile.role === "admin";

  // Seller verification check
  if (requireSellerVerification && !isAdmin) {
    const isVerifiedSeller = verifiedSeller(profile);

    if (!isVerifiedSeller) {
      return <Navigate to="/become-seller" replace />;
    }
  }

  return children;
}
