import { create } from "zustand";
import { supabase } from "../lib/supabase";
import useAuthStore from "./useAuthStore";

const useWalletStore = create((set, get) => ({
  wallet: null,
  transactions: [],
  loading: false,

  fetchWallet: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return;

    set({ loading: true, wallet: null, transactions: [], error: false });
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
    if (!wallet) return;

    const { data } = await supabase
      .from("wallet_transactions")
      .select("*")
      .eq("wallet_id", wallet.id)
      .order("created_at", { ascending: false })
      .limit(20);

    if (get().wallet?.id === wallet.id) set({ transactions: data || [] });
  },

  getBalance: () => {
    return get().wallet?.balance || 0;
  },

  formatBalance: () => {
    if (get().loading) return "...";
    if (!get().wallet || get().wallet.user_id !== useAuthStore.getState().user?.id)
      return "Unavailable";
    const balance = get().wallet.balance;
    return `$${Number(balance).toFixed(2)}`;
  },
}));

export default useWalletStore;
