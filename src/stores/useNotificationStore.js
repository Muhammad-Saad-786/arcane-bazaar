import { watchRows } from "../lib/realtime";
import { create } from "zustand";
import { supabase } from "../lib/supabase";
import toast from "react-hot-toast";

let notificationSubscription = null;

let request = 0;
const inbox = (notifications) => ({
  notifications,
  unreadCount: notifications.filter((n) => !n.read).length,
});
const useNotificationStore = create((set, get) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,

  // Fetch initial notifications & calculate unread
  fetchNotifications: async (userId) => {
    if (!userId) return;
    const current = ++request;
    set({ loading: true });
    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50);

      if (error) throw error;

      if (current === request) set({ ...inbox(data || []), loading: false });
    } catch (err) {
      if (current !== request) return;
      console.error("fetchNotifications error:", err);
      set({ loading: false });
    }
  },

  // Subscribe to live Postgres changes for incoming notifications
  subscribeToNotifications: (userId) => {
    if (!userId || notificationSubscription) return;

    notificationSubscription = watchRows(
      supabase,
      "notifications",
      "user_id",
      userId,
      ({ eventType, new: newNotif }) => {
        const exists = get().notifications.some((n) => n.id === newNotif.id);
        if (get().loading) get().fetchNotifications(userId);
        if (eventType === "UPDATE") {
          if (exists)
            set((state) =>
              inbox(state.notifications.map((n) => (n.id === newNotif.id ? newNotif : n))),
            );
          return;
        }
        if (exists) return;
        set((state) => inbox([newNotif, ...state.notifications].slice(0, 50)));

        toast(newNotif.title || "New notification received", {
          icon: "🔔",
          style: {
            background: "#1E1D24",
            color: "#fff",
            border: "1px solid #2A2932",
          },
        });
      },
      () => get().fetchNotifications(userId),
    );
  },

  unsubscribeFromNotifications: () => {
    ++request;
    set({ ...inbox([]), loading: false });
    if (notificationSubscription) {
      notificationSubscription();
      notificationSubscription = null;
    }
  },

  markAsRead: async (id) => {
    try {
      const { error } = await supabase
        .from("notifications")
        .update({ read: true })
        .eq("id", id)
        .select("id")
        .single();
      if (error) throw error;
      set((state) =>
        inbox(state.notifications.map((n) => (n.id === id ? { ...n, read: true } : n))),
      );
    } catch (err) {
      console.error("markAsRead error:", err);
      toast.error("Couldn't update notifications. Please try again.");
    }
  },

  markAllAsRead: async (userId) => {
    if (!userId) return;
    try {
      const { error } = await supabase
        .from("notifications")
        .update({ read: true })
        .eq("user_id", userId)
        .eq("read", false);
      if (error) throw error;
      if (get().notifications[0]?.user_id === userId)
        await get().fetchNotifications(userId);
      toast.success("All notifications marked as read");
    } catch (err) {
      console.error("markAllAsRead error:", err);
      toast.error("Couldn't update notifications. Please try again.");
    }
  },

  deleteNotification: async (id) => {
    try {
      const { error } = await supabase
        .from("notifications")
        .delete()
        .eq("id", id)
        .select("id")
        .single();
      if (error) throw error;
      set((state) => {
        const target = state.notifications.find((n) => n.id === id);
        const wasUnread = target && !target.read;
        return {
          notifications: state.notifications.filter((n) => n.id !== id),
          unreadCount: wasUnread ? Math.max(0, state.unreadCount - 1) : state.unreadCount,
        };
      });
      toast.success("Notification deleted");
    } catch (err) {
      console.error("deleteNotification error:", err);
      toast.error("Couldn't update notifications. Please try again.");
    }
  },

  deleteAll: async (userId) => {
    if (!userId) return;
    try {
      const { error } = await supabase.from("notifications").delete().eq("user_id", userId);
      if (error) throw error;
      if (get().notifications[0]?.user_id === userId)
        await get().fetchNotifications(userId);
      toast.success("All notifications cleared");
    } catch (err) {
      console.error("deleteAll error:", err);
      toast.error("Couldn't update notifications. Please try again.");
    }
  },
}));

export default useNotificationStore;
