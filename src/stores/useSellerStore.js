import { listingFields } from "../lib/listingFields";
import { sellerReport } from "../lib/sellerReports";
import { transitionOrder, orderRequest } from "../lib/orders";
import { requestCardRefund, triggerOrderEmail } from "../lib/payments";
import useWalletStore from "./useWalletStore";
import { create } from "zustand";
import { supabase } from "../lib/supabase";
import useAuthStore from "./useAuthStore";
import toast from "react-hot-toast";

let orderRequestId = 0;
const useSellerStore = create((set, get) => ({
  stats: {
    totalRevenue: 0,
    monthlyRevenue: 0,
    activeListings: 0,
    pendingOrders: 0,
    completedOrders: 0,
    disputeRate: 0,
    avgRating: 0,
  },
  listings: [],
  orders: [],
  transactions: [],
  reviews: [],
  loading: false,

  fetchStats: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return;

    const [
      { count: activeListings },
      { count: pendingOrders },
      { count: completedOrders },
      report,
      { data: reviews },
    ] = await Promise.all([
      supabase
        .from("listings")
        .select("id", { count: "exact", head: true })
        .eq("seller_id", user.id)
        .eq("status", "active")
        .eq("approval_status", "approved"),
      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("seller_id", user.id)
        .eq("status", "pending"),
      supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("seller_id", user.id)
        .eq("status", "completed"),
      sellerReport(user.id).catch(() => null),
      supabase.from("reviews").select("rating").eq("seller_id", user.id),
    ]);

    const totalRevenue = report?.total ?? null;
    const avgRating = reviews?.length
      ? (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1)
      : 0;
    const disputeRate = null;

    set({
      stats: {
        totalRevenue,
        activeListings: activeListings || 0,
        pendingOrders: pendingOrders || 0,
        completedOrders: completedOrders || 0,
        disputeRate,
        avgRating,
      },
    });
  },

  fetchListings: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return;
    set({ loading: true });
    const { data } = await supabase
      .from("listings")
      .select(
        `${listingFields}, game:games(name, slug, icon), category:listing_categories(name, type), images:listing_images(url, is_cover)`,
      )
      .eq("seller_id", user.id)
      .order("created_at", { ascending: false });
    set({ listings: data || [], loading: false });
  },

  // CRITICAL FIX: Explicitly alias "!buyer_id" to resolve the foreign key ambiguity
  fetchOrders: async () => {
    const request = ++orderRequestId;
    const user = useAuthStore.getState().user;
    if (!user) return;
    try {
      const { data, error } = await supabase
        .from("orders")
        .select(
          `
            *,
            listing:listings(
              id, 
              title, 
              game:games(id, name, slug, icon),
              category:listing_categories(name, type)
            ),
            buyer:profiles!buyer_id(id, username, avatar_url)
          `,
        )
        .eq("seller_id", user.id)
        .order("created_at", { ascending: false });

      if (request !== orderRequestId || useAuthStore.getState().user?.id !== user.id)
        return;
      if (error) {
        set({ orders: [], orderError: true });
        console.error("fetchOrders error:", error);
        return;
      }

      set({ orders: data || [], orderError: false });
    } catch (err) {
      if (request !== orderRequestId) return;
      set({ orders: [], orderError: true });
      console.error("fetchOrders exception:", err);
    }
  },

  fetchTransactions: async () => {
    const user = useAuthStore.getState().user;
    if (!user) return;
    const { data } = await supabase
      .from("transactions")
      .select("*")
      .eq("seller_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50);
    set({ transactions: data || [] });
  },

  deleteListing: async (id) => {
    if (!confirm("Delete this listing permanently?")) return;
    const { data, error } = await supabase
      .from("listings")
      .delete()
      .eq("id", id)
      .eq("seller_id", useAuthStore.getState().user.id)
      .neq("status", "sold")
      .select("id")
      .single();
    if (error || !data) return toast.error("Listing could not be deleted.");
    toast.success("Listing deleted");
    get().fetchListings();
    get().fetchStats();
  },

  updateListingStatus: async (id, status) => {
    const { error } = await supabase
      .from("listings")
      .update({ status })
      .eq("id", id)
      .eq("seller_id", useAuthStore.getState().user.id)
      .neq("status", "sold")
      .select("id")
      .single();
    if (error) return toast.error("This listing could not be updated.");
    toast.success(`Listing ${status}`);
    get().fetchListings();
  },

  changeOrder: async (orderId, action, values) => {
    const existing = get().orders.find((o) => o.id === orderId);
    if (action === "cancel" && existing?.payment_method === "card") {
      try {
        await requestCardRefund({
          orderId,
          kind: "cancel",
          reason: values?.p_reason || "Cancelled by seller",
        });
        toast.success("Order cancelled and card refunded to buyer");
        get().fetchOrders();
        get().fetchStats();
        return { success: true };
      } catch (err) {
        const message = err?.message || "Unable to cancel and refund card order.";
        toast.error(message);
        return { success: false, message };
      }
    }

    const result = await transitionOrder(orderId, action, values);
    if (result.success) {
      toast.success(
        {
          accept: "Order accepted",
          cancel: "Buyer refunded",
          deliver: "Delivery sent for review",
        }[action],
      );
      get().fetchOrders();
      get().fetchStats();
      void useWalletStore.getState().fetchWallet();
      if (action === "deliver") {
        void triggerOrderEmail(orderId, "order_delivered");
      }
    }
    return result;
  },

  acceptOrder: (orderId) => get().changeOrder(orderId, "accept"),

  // ORDER CHAT
  fetchOrderMessages: async (orderId) => {
    const { data } = await supabase
      .from("messages")
      .select("*, sender:profiles!sender_id(username, avatar_url)")
      .eq("order_id", orderId)
      .order("created_at", { ascending: true });
    return data || [];
  },

  sendOrderMessage: async (orderId, content) => {
    const user = useAuthStore.getState().user;
    if (!user || !content.trim()) return null;

    const { data: order } = await supabase
      .from("orders")
      .select("buyer_id, seller_id, listing_id")
      .eq("id", orderId)
      .single();
    if (!order) return null;

    const receiverId = user.id === order.buyer_id ? order.seller_id : order.buyer_id;

    const { data, error } = await supabase
      .from("messages")
      .insert([
        {
          sender_id: user.id,
          receiver_id: receiverId,
          order_id: orderId,
          listing_id: order.listing_id,
          content: content.trim(),
        },
      ])
      .select("*, sender:profiles!sender_id(username, avatar_url)")
      .single();

    if (error) {
      toast.error("Failed to send message");
      return null;
    }
    return data;
  },

  deliverOrderWithProof: async (orderId, proofFile, note = "") => {
    const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
    const extension = extensions[proofFile?.type];
    if (!extension || proofFile.size > 5 * 1024 * 1024) {
      toast.error("Choose a PNG, JPEG or WebP image up to 5 MB.");
      return { success: false };
    }
    const path = orderId + "/" + crypto.randomUUID() + "." + extension;
    const { error } = await supabase.storage.from("order-proof").upload(path, proofFile);
    if (error) {
      toast.error("Couldn't upload proof. Your delivery has not been submitted.");
      return { success: false };
    }
    return get().changeOrder(orderId, "deliver", { p_note: note, p_proof: path });
  },

  rejectOrder: (id, reason) => get().changeOrder(id, "cancel", { p_reason: reason }),

  // WITHDRAWAL REQUEST
  requestWithdrawal: async (amount, method) => {
    const result = await orderRequest("request_wallet_withdrawal", {
      p_amount: amount,
      p_method: method,
    });
    if (!result.success) return result;
    toast.success("Withdrawal request submitted for review.");
    get().fetchTransactions();
    get().fetchStats();
    return { success: true };
  },

  // VACATION MODE
  toggleVacationMode: async (enable) => {
    const user = useAuthStore.getState().user;
    const { data: listings } = await supabase
      .from("listings")
      .select("id")
      .eq("seller_id", user.id)
      .eq("status", "active");

    if (listings?.length > 0) {
      const newStatus = enable ? "hidden" : "active";
      await supabase
        .from("listings")
        .update({ status: newStatus })
        .eq("seller_id", user.id)
        .eq("status", enable ? "active" : "hidden");
    }

    await supabase.from("profiles").update({ vacation_mode: enable }).eq("id", user.id);
    toast.success(
      enable
        ? "Vacation mode ON - All listings hidden"
        : "Vacation mode OFF - Listings visible",
    );
    get().fetchListings();
  },

  // BULK UPLOAD (CSV)
  bulkUploadListings: async (rows, gameId, categoryId) => {
    const user = useAuthStore.getState().user;
    if (!user) throw new Error("User not authenticated");

    const { data: gameCategories } = await supabase
      .from("listing_categories")
      .select("id, name, type")
      .eq("game_id", gameId);

    const categories = gameCategories || [];

    const resolveCategoryId = (row) => {
      if (categoryId) return categoryId;

      if (row.amount_options && row.amount_options.length > 0) {
        const topupCat = categories.find(
          (c) => c.type === "topup" || c.type === "currency",
        );
        if (topupCat) return topupCat.id;
      }

      if (row.service_type || row.target_rank) {
        const boostCat = categories.find((c) => c.type === "boosting");
        if (boostCat) return boostCat.id;
      }

      if (row.item_name || (row.quantity && row.quantity > 1)) {
        const itemCat = categories.find((c) => c.type === "items");
        if (itemCat) return itemCat.id;
      }

      if (row.rank || row.level || row.skin_count || row.hero_count) {
        const accountCat = categories.find((c) => c.type === "account");
        if (accountCat) return accountCat.id;
      }

      return categories[0]?.id || null;
    };

    const listingsToInsert = rows.map((row) => ({
      seller_id: user.id,
      game_id: gameId,
      category_id: resolveCategoryId(row),
      title: row.title,
      description: row.description,
      price: row.price,
      delivery_type: row.delivery_type || "manual",
      delivery_time: row.delivery_time || "30",
      rank: row.rank || null,
      level: row.level || null,
      server: row.server || null,
      hero_count: row.hero_count || 0,
      skin_count: row.skin_count || 0,
      amount_options: row.amount_options || [],
      delivery_method: row.delivery_method || null,
      region: row.region || null,
      platform: row.platform || null,
      service_type: row.service_type || null,
      target_rank: row.target_rank || null,
      item_name: row.item_name || null,
      quantity: row.quantity || 1,
      status: "active",
    }));

    const { error } = await supabase.from("listings").insert(listingsToInsert);
    if (error) throw new Error(error.message);

    return { success: true };
  },

  getSellerLevel: () => {
    const { stats } = get();
    const orders = stats.completedOrders || 0;

    if (orders >= 200)
      return {
        name: "Elite",
        color: "text-arcane-gold",
        bg: "bg-arcane-gold/10",
        minOrders: 200,
        fee: "5%",
      };
    if (orders >= 50)
      return {
        name: "Professional",
        color: "text-purple-400",
        bg: "bg-purple-500/10",
        minOrders: 50,
        fee: "6%",
      };
    if (orders >= 10)
      return {
        name: "Experienced",
        color: "text-blue-400",
        bg: "bg-blue-500/10",
        minOrders: 10,
        fee: "7%",
      };
    return {
      name: "New Seller",
      color: "text-green-400",
      bg: "bg-green-500/10",
      minOrders: 0,
      fee: "8%",
    };
  },
}));

export default useSellerStore;
