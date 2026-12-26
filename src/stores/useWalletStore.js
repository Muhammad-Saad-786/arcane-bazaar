import { create } from "zustand";
import { supabase } from "../lib/supabase";
import { getPaymentConfig } from "../lib/payments";
import useAuthStore from "./useAuthStore";

let walletChannel = null;
let subscribedUserId = null;
let focusHandler = null;
let modeFetched = false;

const useWalletStore = create((set, get) => ({
  wallet: null,
  transactions: [],
  withdrawals: [],
  activeMode: "live",
  cardEnabled: false,
  loading: false,
  error: false,

  syncPaymentMode: async (force = false) => {
    if (modeFetched && !force) return get().activeMode;
    try {
      const cfg = await getPaymentConfig();
      modeFetched = true;
      const nextMode = cfg?.cardEnabled && cfg?.mode === "sandbox" ? "sandbox" : "live";
      set({ activeMode: nextMode, cardEnabled: Boolean(cfg?.cardEnabled) });
      return nextMode;
    } catch {
      return get().activeMode;
    }
  },

  fetchWallet: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return null;

    const sameUser = get().wallet?.user_id === user.id;
    set({
      loading: !sameUser,
      error: false,
      ...(sameUser ? {} : { wallet: null, transactions: [], withdrawals: [] }),
    });

    const { data, error } = await supabase
      .from("wallets")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    if (user.id !== useAuthStore.getState().user?.id) return null;
    if (error) {
      set({ loading: false, error: !sameUser });
      return get().wallet;
    }
    const resolved = data || {
      id: null,
      user_id: user.id,
      balance: 0,
      sandbox_balance: 0,
      frozen_balance: 0,
      reserved_balance: 0,
      currency: "USD",
    };
    set({ wallet: resolved, loading: false, error: false });
    return resolved;
  },

  fetchTransactions: async () => {
    const { wallet } = get();
    const user = useAuthStore.getState().user;
    if (!user) return;

    const [walletRes, withdrawalRes] = await Promise.all([
      wallet?.id
        ? supabase
            .from("wallet_transactions")
            .select("*")
            .eq("wallet_id", wallet.id)
            .order("created_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: [] }),
      supabase
        .from("transactions")
        .select("*")
        .eq("seller_id", user.id)
        .eq("type", "withdrawal")
        .order("created_at", { ascending: false })
        .limit(30),
    ]);

    if (user.id === useAuthStore.getState().user?.id) {
      set({
        transactions: walletRes?.data || [],
        withdrawals: withdrawalRes?.data || [],
      });
    }
  },

  subscribeToWallet: (userId) => {
    if (!userId) return;
    if (subscribedUserId === userId && walletChannel) return;
    get().unsubscribeFromWallet();
    subscribedUserId = userId;

    void get().syncPaymentMode();
    void get().fetchWallet();

    walletChannel = supabase
      .channel(`wallet:live:${userId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "wallets",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (payload.new && payload.new.user_id === userId) {
            set({ wallet: payload.new, loading: false, error: false });
          } else {
            void get().fetchWallet();
          }
        },
      )
      .subscribe();

    if (typeof window !== "undefined") {
      focusHandler = () => {
        if (document.visibilityState !== "hidden" && subscribedUserId === userId) {
          void get().fetchWallet();
        }
      };
      window.addEventListener("focus", focusHandler);
    }
  },

  unsubscribeFromWallet: () => {
    if (walletChannel) {
      void supabase.removeChannel(walletChannel);
      walletChannel = null;
    }
    if (focusHandler && typeof window !== "undefined") {
      window.removeEventListener("focus", focusHandler);
      focusHandler = null;
    }
    subscribedUserId = null;
    set({ wallet: null, transactions: [], withdrawals: [], loading: false, error: false });
  },

  getBalance: () => Number(get().wallet?.balance || 0),

  getSandboxBalance: () => Number(get().wallet?.sandbox_balance || 0),

  getActiveBalance: (mode) => {
    const w = get().wallet;
    if (!w || w.user_id !== useAuthStore.getState().user?.id) return null;
    const effective = mode || get().activeMode || "live";
    return effective === "sandbox"
      ? Number(w.sandbox_balance || 0)
      : Number(w.balance || 0);
  },

  formatBalance: (mode) => {
    if (get().loading && !get().wallet) return "...";
    const w = get().wallet;
    if (!w || w.user_id !== useAuthStore.getState().user?.id) return "$0.00";
    const effective = mode || get().activeMode || "live";
    const balance =
      effective === "sandbox" ? (w.sandbox_balance ?? 0) : (w.balance ?? 0);
    return `$${Number(balance).toFixed(2)}`;
  },
}));

export default useWalletStore;
