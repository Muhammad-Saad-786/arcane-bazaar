import { readAssurance } from "../lib/assurance";
import { create } from "zustand";
import { verifiedSeller } from "../lib/safety";
import { supabase } from "../lib/supabase";
import toast from "react-hot-toast";

let assuranceRequest = 0;

function decodeJwtAal(accessToken) {
  try {
    const part = String(accessToken || "").split(".")[1];
    if (!part) return null;
    const base64 = part.replaceAll("-", "+").replaceAll("_", "/");
    const pad = "=".repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(atob(base64 + pad));
    return json?.aal || null;
  } catch {
    return null;
  }
}

const useAuthStore = create((set, get) => ({
  user: null,
  profile: null,
  session: null,
  loading: false,
  initializing: true,
  error: null,

  assurance: null,
  checkSession: async () => {
    const session = get().session;
    if (!session) return;
    const id = ++assuranceRequest;
    const readWithRetry = async () => {
      try {
        return await readAssurance(supabase.auth.mfa);
      } catch {
        await new Promise((r) => setTimeout(r, 600));
        return readAssurance(supabase.auth.mfa);
      }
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
    } catch {
      if (id !== assuranceRequest || get().session?.user?.id !== session.user.id) return;
      // Do not lock out an already-verified AAL2 session on a transient network hiccup.
      const prev = get().assurance;
      const jwtAal = decodeJwtAal(get().session?.access_token);
      if (prev && !prev.required && !prev.error && jwtAal === "aal2") {
        set({ initializing: false });
        return;
      }
      set({ initializing: false, assurance: { error: true }, profile: null });
    }
  },

  initialize: () => {
    // Supabase persists the session. Do not rehydrate an old profile or cached role.
    localStorage.removeItem("arcane_auth_storage");
    let active = true;
    let timer;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      clearTimeout(timer);
      ++assuranceRequest;
      const user = session?.user;
      if (!user) {
        set({
          user: null,
          profile: null,
          session: null,
          recordedToken: null,
          assurance: null,
          initializing: false,
        });
        return;
      }
      const sameUser = get().user?.id === user.id;
      const sameToken = sameUser && get().session?.access_token === session.access_token;
      const jwtAal = decodeJwtAal(session.access_token);
      const prevAssurance = get().assurance;

      // Supabase GoTrue v2 re-emits SIGNED_IN and TOKEN_REFRESHED on tab focus and silent
      // token rotations. Never wipe a verified AAL2 session or re-trigger the 2FA screen.
      const mfaJustVerified = event === "MFA_CHALLENGE_VERIFIED" && sameUser;
      const verifiedSameUser =
        sameUser &&
        prevAssurance &&
        !prevAssurance.required &&
        !prevAssurance.error &&
        (sameToken ||
          event === "TOKEN_REFRESHED" ||
          event === "USER_UPDATED" ||
          (event === "SIGNED_IN" && (jwtAal === "aal2" || prevAssurance.factors?.length === 0)));

      const nextAssurance = mfaJustVerified
        ? {
            ...(prevAssurance || {}),
            level: jwtAal || "aal2",
            required: false,
            error: false,
          }
        : verifiedSameUser
          ? {
              ...prevAssurance,
              level: jwtAal || prevAssurance.level,
            }
          : null;

      set({
        session,
        user,
        profile: nextAssurance && get().profile ? get().profile : null,
        assurance: nextAssurance,
        initializing: !nextAssurance,
      });
      timer = setTimeout(() => {
        if (active) get().checkSession();
      }, 0);
    });
    return () => {
      active = false;
      ++assuranceRequest;
      clearTimeout(timer);
      subscription.unsubscribe();
    };
  },

  // The profile is authoritative. A historical inquiry cannot grant a role.
  fetchProfile: async (userId) => {
    if (!userId) return;
    try {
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
      if (get().user?.id !== userId) return;
      const updatedProfile = { ...data, is_seller_verified: verifiedSeller(data) };
      set({ profile: updatedProfile });
      return updatedProfile;
    } catch (err) {
      if (get().user?.id === userId) set({ profile: null });
      console.error("Error in fetchProfile:", err);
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
