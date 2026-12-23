import { readAssurance } from "../lib/assurance";
import { create } from "zustand";
import { verifiedSeller } from "../lib/safety";
import { supabase } from "../lib/supabase";
import toast from "react-hot-toast";

let assuranceRequest = 0;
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
    try {
      const assurance = await readAssurance(supabase.auth.mfa);
      if (id !== assuranceRequest || get().session !== session) return;
      set({ assurance });
      if (assurance.required) {
        set({ initializing: false, profile: null });
        return;
      }
      await get().fetchProfile(session.user.id);
      if (id !== assuranceRequest || get().session !== session) return;
      set({ initializing: false });
      if (
        get().profile &&
        !get().profile.banned &&
        get().recordedToken !== session.access_token
      ) {
        set({ recordedToken: session.access_token });
        // Optional until the account security migration is installed.
        supabase.rpc("account_activity").then(({ error }) => {
          if (error && get().session === session) set({ recordedToken: null });
        });
      }
    } catch {
      if (id === assuranceRequest && get().session === session)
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
      const same =
        get().user?.id === user.id && get().session?.access_token === session.access_token;
      // Keep a verified page mounted during routine token refreshes, but never
      // render it for a different account or a new sign-in awaiting a code.
      const refresh = event === "TOKEN_REFRESHED" && get().user?.id === user.id;
      const preserve =
        (same ||
          refresh ||
          (event === "MFA_CHALLENGE_VERIFIED" && get().user?.id === user.id)) &&
        get().assurance;
      set({
        session,
        user,
        profile: preserve ? get().profile : null,
        assurance: preserve || null,
        initializing: !preserve,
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
