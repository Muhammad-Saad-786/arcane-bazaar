import { Medal as LMedal, Gem as LGem, Crown as LCrown } from "lucide-react";
import { create } from "zustand";
import toast from "react-hot-toast";
import { supabase } from "../lib/supabase";
import useAuthStore from "./useAuthStore";
import useWalletStore from "./useWalletStore";

export const LOYALTY_TIERS = [
  { key: "bronze", name: "Bronze", color: "text-amber-600", bg: "bg-amber-600/10", icon: LMedal, min: 0 },
  { key: "silver", name: "Silver", color: "text-gray-300", bg: "bg-gray-300/10", icon: LMedal, min: 100 },
  { key: "gold", name: "Gold", color: "text-arcane-gold", bg: "bg-arcane-gold/10", icon: LMedal, min: 500 },
  { key: "diamond", name: "Diamond", color: "text-cyan-400", bg: "bg-cyan-400/10", icon: LGem, min: 2000 },
  { key: "elite", name: "Elite", color: "text-arcane-purple", bg: "bg-arcane-purple/10", icon: LCrown, min: 5000 },
];

export function getTierForPoints(points = 0, explicitTier = null) {
  const num = Number(points || 0);
  if (explicitTier) {
    const found = LOYALTY_TIERS.find((t) => t.key === String(explicitTier).toLowerCase());
    if (found && num >= found.min) return found;
  }
  return [...LOYALTY_TIERS].reverse().find((t) => num >= t.min) || LOYALTY_TIERS[0];
}

export function getNextTierForPoints(points = 0) {
  const num = Number(points || 0);
  const next = LOYALTY_TIERS.find((t) => t.min > num);
  if (!next) return null;
  return {
    ...next,
    pointsNeeded: Math.max(0, next.min - num),
  };
}

export function getProgressForPoints(points = 0) {
  const num = Number(points || 0);
  const current = getTierForPoints(num);
  const next = getNextTierForPoints(num);
  if (!next) return 100;
  const span = Math.max(1, next.min - current.min);
  return Math.min(100, Math.max(0, Math.round(((num - current.min) / span) * 100)));
}

const useLoyaltyStore = create((set, get) => ({
  summary: null,
  loading: false,
  error: "",
  busyAction: "",

  fetchSummary: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return null;
    set({ loading: !get().summary, error: "" });
    const { data, error } = await supabase.rpc("get_loyalty_summary");
    if (error) {
      set({ loading: false, error: error.message || "Could not load loyalty progress." });
      return null;
    }
    set({ summary: data, loading: false, error: "" });
    return data;
  },

  claimAchievement: async (achievementId) => {
    if (get().busyAction) return { success: false };
    set({ busyAction: `claim:${achievementId}` });
    try {
      const { data, error } = await supabase.rpc("claim_loyalty_achievement", {
        p_achievement_id: achievementId,
      });
      if (error) throw error;
      toast.success(`Unlocked! +${data.awarded} Loyalty Points added.`);
      const uid = useAuthStore.getState().user?.id;
      await Promise.all([
        get().fetchSummary(),
        uid ? useAuthStore.getState().fetchProfile(uid) : Promise.resolve(),
      ]);
      return { success: true, data };
    } catch (err) {
      toast.error(err?.message || "Could not claim achievement.");
      return { success: false };
    } finally {
      set({ busyAction: "" });
    }
  },

  redeemPoints: async (points, mode = "live") => {
    if (get().busyAction) return { success: false };
    set({ busyAction: "redeem" });
    try {
      const { data, error } = await supabase.rpc("redeem_loyalty_points", {
        p_points: Number(points),
        p_mode: mode === "sandbox" ? "sandbox" : "live",
      });
      if (error) throw error;
      toast.success(`$${Number(data.credited_usd).toFixed(2)} USD credited to your wallet!`);
      const uid = useAuthStore.getState().user?.id;
      await Promise.all([
        get().fetchSummary(),
        uid ? useAuthStore.getState().fetchProfile(uid) : Promise.resolve(),
        useWalletStore.getState().fetchWallet(),
      ]);
      return { success: true, data };
    } catch (err) {
      toast.error(err?.message || "Could not redeem points.");
      return { success: false };
    } finally {
      set({ busyAction: "" });
    }
  },

  getCurrentTier: () => {
    const profile = useAuthStore.getState().profile;
    const pts = get().summary?.points ?? profile?.loyalty_points ?? 0;
    return getTierForPoints(pts, get().summary?.tier ?? profile?.loyalty_tier);
  },

  getPoints: () => {
    const profile = useAuthStore.getState().profile;
    return Number(get().summary?.points ?? profile?.loyalty_points ?? 0);
  },

  getNextTier: () => getNextTierForPoints(get().getPoints()),

  getTierProgress: () => getProgressForPoints(get().getPoints()),
}));

export default useLoyaltyStore;
