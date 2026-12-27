import {
  decodeJwtAal,
  extractVerifiedTotpFactors,
  hasStoredRefreshSession,
  isJwtUnexpired,
  readAssurance,
  resolveAuthTransition,
} from "../lib/assurance";
import { create } from "zustand";
import { verifiedSeller } from "../lib/safety";
import { supabase } from "../lib/supabase";
import toast from "react-hot-toast";

const AUTH_STORAGE_KEY = "zaza-auth-token";
let assuranceRequest = 0;
let pendingCheckTimer = null;

function isSessionRevokedError(err) {
  const code = String(err?.code || "").toLowerCase();
  const name = String(err?.name || "");
  const status = Number(err?.status || 0);
  return (
    name === "AuthSessionMissingError" ||
    code === "session_not_found" ||
    code === "refresh_token_not_found" ||
    code === "invalid_grant" ||
    status === 401 ||
    status === 403
  );
}

const useAuthStore = create((set, get) => ({
  user: null,
  profile: null,
  session: null,
  loading: false,
  initializing: true,
  error: null,
  recordedToken: null,

  assurance: null,
  checkSession: async () => {
    if (pendingCheckTimer) {
      clearTimeout(pendingCheckTimer);
      pendingCheckTimer = null;
    }
    const session = get().session;
    if (!session) return;
    const id = ++assuranceRequest;
    const readWithRetry = async () => {
      let lastError;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await readAssurance(supabase.auth.mfa);
        } catch (err) {
          lastError = err;
          if (isSessionRevokedError(err) || attempt === 2) throw err;
          await new Promise((r) => setTimeout(r, attempt === 0 ? 450 : 1200));
        }
      }
      throw lastError;
    };
    try {
      const assurance = await readWithRetry();
      if (id !== assuranceRequest || get().session?.user?.id !== session.user.id) return;
      set({ assurance });
      if (assurance.required) {
        set({ initializing: false, profile: null });
        return;
      }
      await get().fetchProfile(session.user.id);
      if (id !== assuranceRequest || get().session?.user?.id !== session.user.id) return;
      set({ initializing: false });
      if (
        get().profile &&
        !get().profile.banned &&
        get().recordedToken !== session.access_token
      ) {
        set({ recordedToken: session.access_token });
        // Optional until the account security migration is installed.
        supabase.rpc("account_activity").then(({ error }) => {
          if (error && get().session?.access_token === session.access_token) {
            set({ recordedToken: null });
          }
        });
      }
    } catch (err) {
      if (id !== assuranceRequest || get().session?.user?.id !== session.user.id) return;
      // Do not lock out an already-verified AAL2 session on a transient /auth/v1/user hiccup.
      // Never bypass for AAL1 or when Supabase explicitly reports a revoked/invalid session.
      const prev = get().assurance;
      const activeSession = get().session;
      const jwtAal = decodeJwtAal(activeSession?.access_token);
      if (!isSessionRevokedError(err) && jwtAal === "aal2" && isJwtUnexpired(activeSession?.access_token)) {
        if (prev && !prev.required && !prev.error && get().profile?.id === activeSession.user.id) {
          set({ initializing: false });
          return;
        }
        // Server-authoritative verification: my_marketplace_profile() enforces active
        // auth.sessions + aal2 in Postgres. Only recover if the database accepts the token.
        const loadedProfile = await get().fetchProfile(activeSession.user.id);
        if (id !== assuranceRequest || get().session?.user?.id !== activeSession.user.id) return;
        if (loadedProfile) {
          const fallbackFactors = prev?.factors?.length
            ? prev.factors
            : extractVerifiedTotpFactors(activeSession.user);
          set({
            assurance: {
              factors: fallbackFactors,
              required: false,
              level: "aal2",
              error: false,
            },
            initializing: false,
          });
          return;
        }
      }
      set({ initializing: false, assurance: { error: true }, profile: null });
    }
  },

  initialize: () => {
    // Supabase persists the session. Do not rehydrate an old profile or cached role.
    try {
      localStorage.removeItem("arcane_auth_storage");
    } catch {
      // Ignore storage access errors
    }
    let active = true;
    let recoveryAttempted = false;

    const applySession = (event, session) => {
      if (!active) return;
      if (pendingCheckTimer) {
        clearTimeout(pendingCheckTimer);
        pendingCheckTimer = null;
      }
      ++assuranceRequest;
      const next = resolveAuthTransition({
        event,
        session,
        prevState: get(),
      });
      set({
        session: next.session,
        user: next.user,
        profile: next.profile,
        assurance: next.assurance,
        initializing: next.initializing,
        ...(next.user ? {} : { recordedToken: null }),
      });
      if (next.shouldCheckSession) {
        pendingCheckTimer = setTimeout(() => {
          pendingCheckTimer = null;
          if (active) get().checkSession();
        }, 0);
      }
    };

    const recoverPersistedSession = async () => {
      if (!active || recoveryAttempted) return;
      recoveryAttempted = true;
      const recoveryId = ++assuranceRequest;
      // Give any sibling tab finishing a concurrent refresh a brief moment to commit to storage.
      await new Promise((r) => setTimeout(r, 350));
      if (!active || recoveryId !== assuranceRequest || get().user) return;
      try {
        const { data } = await supabase.auth.getSession();
        if (!active || recoveryId !== assuranceRequest || get().user) return;
        if (data?.session?.user) {
          applySession("INITIAL_SESSION", data.session);
          return;
        }
        if (typeof localStorage !== "undefined" && hasStoredRefreshSession(localStorage, AUTH_STORAGE_KEY)) {
          const { data: refreshed } = await supabase.auth.refreshSession();
          if (!active || recoveryId !== assuranceRequest || get().user) return;
          if (refreshed?.session?.user) {
            applySession("TOKEN_REFRESHED", refreshed.session);
            return;
          }
        }
      } catch {
        // Fall through to signed-out state if recovery fails.
      }
      if (!active || recoveryId !== assuranceRequest || get().user) return;
      set({
        user: null,
        profile: null,
        session: null,
        recordedToken: null,
        assurance: null,
        initializing: false,
      });
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const user = session?.user;
      if (!user) {
        // If GoTrue emitted INITIAL_SESSION(null) due to a transient refresh failure or
        // cross-tab AuthRefreshDiscardedError while a refresh_token is still persisted in
        // localStorage, attempt one clean recovery before redirecting the user to /login.
        if (
          event === "INITIAL_SESSION" &&
          !recoveryAttempted &&
          typeof localStorage !== "undefined" &&
          hasStoredRefreshSession(localStorage, AUTH_STORAGE_KEY)
        ) {
          set({ initializing: true });
          void recoverPersistedSession();
          return;
        }
        applySession(event, null);
        return;
      }
      recoveryAttempted = false;
      applySession(event, session);
    });

    // Cross-tab fallback sync in case BroadcastChannel misses a sibling tab's refresh or 2FA upgrade.
    const handleStorageSync = (e) => {
      if (!active || e.key !== AUTH_STORAGE_KEY) return;
      if (!e.newValue) {
        if (get().user) applySession("SIGNED_OUT", null);
        return;
      }
      supabase.auth
        .getSession()
        .then(({ data }) => {
          if (!active) return;
          const incoming = data?.session;
          if (
            incoming?.user &&
            incoming.access_token !== get().session?.access_token
          ) {
            applySession("TOKEN_REFRESHED", incoming);
          }
        })
        .catch(() => {});
    };
    if (typeof window !== "undefined") {
      window.addEventListener("storage", handleStorageSync);
    }

    return () => {
      active = false;
      ++assuranceRequest;
      if (pendingCheckTimer) {
        clearTimeout(pendingCheckTimer);
        pendingCheckTimer = null;
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", handleStorageSync);
      }
      subscription.unsubscribe();
    };
  },

  // The profile is authoritative. A historical inquiry cannot grant a role.
  fetchProfile: async (userId) => {
    if (!userId) return null;
    const loadOnce = async () => {
      let { data, error } = await supabase.rpc("my_marketplace_profile");
      // During a rolling release the previous database may not expose the RPC yet.
      // Never fall back after an authorization failure or an empty response.
      if (error?.code === "PGRST202") {
        ({ data, error } = await supabase
          .from("profiles")
          .select(
            "id,username,email,avatar_url,created_at,role,banned,verified_seller,kyc_verified,kyc_provider,bio,loyalty_points,loyalty_tier,trust_score",
          )
          .eq("id", userId)
          .single());
      }
      if (error || data?.id !== userId)
        throw error || new Error("Account verification required");
      return data;
    };

    try {
      let data;
      try {
        data = await loadOnce();
      } catch (firstErr) {
        if (isSessionRevokedError(firstErr)) throw firstErr;
        await new Promise((r) => setTimeout(r, 500));
        data = await loadOnce();
      }
      if (get().user?.id !== userId) return null;
      const updatedProfile = { ...data, is_seller_verified: verifiedSeller(data) };
      set({ profile: updatedProfile });
      return updatedProfile;
    } catch (err) {
      // Preserve an already-loaded profile on transient background refresh hiccups
      // so tab focus never kicks the user to "Profile unavailable".
      const existing = get().profile;
      if (get().user?.id === userId && (!existing || existing.id !== userId || isSessionRevokedError(err))) {
        set({ profile: null });
      }
      console.error("Error in fetchProfile:", err);
      return null;
    }
  },

  // Email Sign Up
  signUp: async (email, password, username) => {
    set({ loading: true, error: null });
    try {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { username },
        },
      });

      if (error) {
        console.error("SignUp error:", error.message);
        toast.error(error.message);
        return { success: false, error: error.message };
      }

      if (data?.user?.identities?.length === 0) {
        toast.error("This email is already registered");
        return { success: false };
      }

      toast.success("Verification code sent to your email!");
      return { success: true, email: email };
    } catch (error) {
      console.error("SignUp error:", error);
      toast.error("Registration failed");
      return { success: false };
    } finally {
      set({ loading: false });
    }
  },

  // Email Sign In
  signIn: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      return { success: true };
    } catch (error) {
      set({ error: error.message });
      toast.error(error.message);
      return { success: false, error: error.message };
    } finally {
      set({ loading: false });
    }
  },

  // Google Sign In
  signInWithGoogle: async (from = "/") => {
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo:
            window.location.origin +
            "/auth/callback?next=" +
            encodeURIComponent(typeof from === "string" ? from : "/"),
        },
      });
      if (error) {
        console.error("Google sign in error:", error.message);
        toast.error("Failed to sign in with Google: " + error.message);
      }
    } catch (error) {
      console.error("Google sign in error:", error);
      toast.error("Failed to sign in with Google");
    }
  },

  // Facebook Sign In
  signInWithFacebook: async (from = "/") => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "facebook",
      options: {
        redirectTo:
          window.location.origin +
          "/auth/callback?next=" +
          encodeURIComponent(typeof from === "string" ? from : "/"),
      },
    });
    if (error) toast.error(error.message);
  },

  // Discord Sign In
  signInWithDiscord: async (from = "/") => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "discord",
      options: {
        redirectTo:
          window.location.origin +
          "/auth/callback?next=" +
          encodeURIComponent(typeof from === "string" ? from : "/"),
      },
    });
    if (error) toast.error(error.message);
  },

  // Forgot Password
  forgotPassword: async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) {
      toast.error(error.message);
      return { success: false };
    }
    toast.success("Reset link sent to your email!");
    return { success: true };
  },

  // Reset Password
  resetPassword: async (newPassword) => {
    const { error } = await supabase.auth.updateUser({
      password: newPassword,
    });
    if (error) {
      toast.error(error.message);
      return { success: false };
    }
    toast.success("Password updated!");
    return { success: true };
  },

  // Sign Out
  signOut: async () => {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) {
      toast.error("Unable to sign out. Try again.");
      return false;
    }
    toast.success("Logged out");
    return true;
  },

  // Update Profile
  updateProfile: async (updates) => {
    const user = get().user;
    if (!user) return { success: false };
    const { error } = await supabase.from("profiles").update(updates).eq("id", user.id);
    if (error) return { success: false, error: error.message };
    await get().fetchProfile(user.id);
    return { success: true };
  },

  clearError: () => set({ error: null }),
}));
export default useAuthStore;
