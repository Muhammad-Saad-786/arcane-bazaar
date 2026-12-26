import { create } from "zustand";
import { supabase } from "../lib/supabase";
import useAuthStore from "./useAuthStore";

const useWalletStore = create((set, get) => ({
  wallet: null,
  transactions: [],
  withdrawals: [],
  loading: false,
  error: false,

  fetchWallet: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return;

    set({ loading: true, wallet: null, transactions: [], withdrawals: [], error: false });
    const { data, error } = await supabase
      .from("wallets")
      .select("*")
      .eq("user_id", user.id)
      .single();

    if (user.id !== useAuthStore.getState().user?.id) return;
    set({ wallet: data, loading: false, error: !!error });
  },

  fetchTransactions: async () => {
    const { wallet } = get();
    const user = useAuthStore.getState().user;
    if (!wallet || !user) return;

    const [{ data: walletTx }, { data: withdrawalTx }] = await Promise.all([
      supabase
        .from("wallet_transactions")
        .select("*")
        .eq("wallet_id", wallet.id)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("transactions")
        .select("*")
        .eq("seller_id", user.id)
        .eq("type", "withdrawal")
        .order("created_at", { ascending: false })
        .limit(30),
    ]);

    if (get().wallet?.id === wallet.id) {
      set({
        transactions: walletTx || [],
        withdrawals: withdrawalTx || [],
      });
    }
  },

  getBalance: () => {
    return Number(get().wallet?.balance || 0);
  },

  getSandboxBalance: () => {
    return Number(get().wallet?.sandbox_balance || 0);
  },

  getActiveBalance: (mode = "live") => {
    const w = get().wallet;
    if (!w || w.user_id !== useAuthStore.getState().user?.id) return null;
    return mode === "sandbox" ? Number(w.sandbox_balance || 0) : Number(w.balance || 0);
  },

  formatBalance: (mode = "live") => {
    if (get().loading) return "...";
    if (!get().wallet || get().wallet.user_id !== useAuthStore.getState().user?.id)
      return "Unavailable";
    const balance =
      mode === "sandbox"
        ? get().wallet.sandbox_balance ?? 0
        : get().wallet.balance ?? 0;
    return `$${Number(balance).toFixed(2)}`;
  },
}));

export default useWalletStore;
