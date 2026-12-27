import { watchRows } from "../lib/realtime";
import { create } from "zustand";
import { supabase } from "../lib/supabase";
import { orderRequest, transitionOrder } from "../lib/orders";
import { requestCardRefund, triggerOrderEmail } from "../lib/payments";
import useWalletStore from "./useWalletStore";
import useAuthStore from "./useAuthStore";
import useThemeStore from "./useThemeStore";
import toast from "react-hot-toast";

let orderSubscription = null;
let requestId = 0;

const useOrderStore = create((set, get) => ({
  error: false,
  orders: [],
  activeOrder: null,
  loading: false,
  submitting: false,

  // Fetch buyer's orders with full relations
  fetchBuyerOrders: async (userId) => {
    if (!userId) return;
    const request = ++requestId;
    set({
      loading: !get().orders.length || get().orders[0].buyer_id !== userId,
      error: false,
    });
    try {
      const { data, error } = await supabase
        .from("orders")
        .select(
          `
            *,
            listing:listings(
              id, 
              title, 
              price, 
              delivery_time, 
              instant_delivery, 
              delivery_type,
              game:games(id, name, slug, icon), 
              category:listing_categories(name, type)
            ),
            seller:profiles!seller_id(id, username, avatar_url, verified_seller, rating)
          `,
        )
        .eq("buyer_id", userId)
        .order("created_at", { ascending: false });

      if (request !== requestId) return;
      if (error) throw error;
      set({ orders: data || [], loading: false });
    } catch (err) {
      if (request !== requestId) return;
      console.error("fetchBuyerOrders error:", err);
      set({ loading: false, error: true, orders: [] });
    }
  },

  createOrder: async (args) => {
    if (get().submitting) return { success: false };
    set({ submitting: true });
    try {
      const result = await orderRequest("place_wallet_order", args);
      if (result?.success && result?.orderId) {
        void useWalletStore.getState().fetchWallet();
        void triggerOrderEmail(result.orderId, "order_placed");
      }
      return result;
    } finally {
      set({ submitting: false });
    }
  },

  changeOrder: async (id, buyerId, action, values) => {
    const existing = get().orders.find((o) => o.id === id);
    if (action === "cancel" && existing?.payment_method === "card") {
      try {
        await requestCardRefund({
          orderId: id,
          kind: "cancel",
          reason: values?.p_reason || "Cancelled by buyer",
        });
        toast.success("Order cancelled and refund sent to your card.");
        get().fetchBuyerOrders(buyerId);
        void useWalletStore.getState().fetchWallet();
        return { success: true };
      } catch (err) {
        const message = err?.message || "Unable to cancel card order.";
        toast.error(message);
        return { success: false, message };
      }
    }

    const result = await transitionOrder(id, action, values);
    if (result.success) {
      toast.success(
        {
          confirm: "Delivery confirmed, payment released, and loyalty points earned!",
          cancel: "Order cancelled and wallet refunded.",
          dispute: "Dispute opened.",
        }[action],
      );
      get().fetchBuyerOrders(buyerId);
      void useWalletStore.getState().fetchWallet();
      if (action === "confirm") {
        void useAuthStore.getState().fetchProfile(buyerId);
        void triggerOrderEmail(id, "order_completed");
      }
    }
    return result;
  },

  // Live order listener
  subscribeToOrders: (userId) => {
    if (!userId || orderSubscription) return;

    orderSubscription = watchRows(
      supabase,
      "orders",
      "buyer_id",
      userId,
      (payload) => {
        if (payload.eventType === "UPDATE") {
          const updated = payload.new;
          if (updated.status === "delivered") {
            const isLight = useThemeStore.getState().theme === "light";
            toast("Your order has been marked as Delivered! Please inspect.", {
              style: isLight
                ? {
                    background: "#ffffff",
                    color: "#0f172a",
                    border: "1px solid #e2e8f0",
                    boxShadow: "0 10px 24px -6px rgba(15, 23, 42, 0.14)",
                  }
                : {
                    background: "#1E1D24",
                    color: "#fff",
                    border: "1px solid #2A2932",
                  },
            });
          }
        }
        get().fetchBuyerOrders(userId);
      },
      () => get().fetchBuyerOrders(userId),
    );
  },

  unsubscribeFromOrders: () => {
    if (orderSubscription) {
      orderSubscription();
      ++requestId;
      set({ orders: [], activeOrder: null, loading: false, error: false });
      orderSubscription = null;
    }
  },
}));

export default useOrderStore;
