import { watchRows } from "../lib/realtime";
import { create } from "zustand";
import { supabase } from "../lib/supabase";
import toast from "react-hot-toast";
import useThemeStore from "./useThemeStore";

let notificationSubscription = null;
let subscribedUserId = null;
let reconciliationTimer = null;
let focusCleanup = null;
let request = 0;

const inbox = (notifications) => ({
  notifications,
  unreadCount: notifications.filter((n) => !n.read).length,
});

function playNotificationChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.05, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
    setTimeout(() => ctx.close().catch(() => {}), 250);
  } catch {
    // Ignore autoplay restrictions before user gesture.
  }
}

function showLiveNotificationToast(newNotif) {
  const title = newNotif.title || "New notification";
  const detail = newNotif.message ? `${title} — ${newNotif.message}` : title;
  const isLight = useThemeStore.getState().theme === "light";
  toast(detail, {
    id: `notif-${newNotif.id}`,
    duration: 5000,
    style: isLight
      ? {
          background: "#ffffff",
          color: "#0f172a",
          border: "1px solid rgba(180, 83, 9, 0.35)",
          boxShadow: "0 10px 24px -6px rgba(15, 23, 42, 0.14)",
          fontSize: "13px",
        }
      : {
          background: "#1E1D24",
          color: "#fff",
          border: "1px solid rgba(245, 158, 11, 0.45)",
          fontSize: "13px",
        },
  });
}

const useNotificationStore = create((set, get) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,
  initializedForUser: null,

  fetchNotifications: async (userId, { silent = false } = {}) => {
    if (!userId) return;
    const current = ++request;
    const hadRows = get().initializedForUser === userId;
    if (!silent && !hadRows) set({ loading: true });
    try {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(50);

      if (error) throw error;
      if (current !== request) return;

      const rows = data || [];
      // If we reconciled in the background and caught a newly created unread notification
      // that arrived while a socket was reconnecting, toast it cleanly once.
      if (silent && hadRows) {
        const prevIds = new Set(get().notifications.map((n) => n.id));
        const fresh = rows.filter((n) => !prevIds.has(n.id) && !n.read);
        if (fresh.length > 0 && fresh.length <= 3) {
          fresh.forEach((item) => showLiveNotificationToast(item));
          playNotificationChime();
        }
      }

      set({ ...inbox(rows), loading: false, initializedForUser: userId });
    } catch (err) {
      if (current !== request) return;
      console.error("fetchNotifications error:", err);
      set({ loading: false });
    }
  },

  // Global app-level subscription: stays live across EVERY page until sign-out!
  subscribeToNotifications: (userId) => {
    if (!userId) return;
    if (notificationSubscription && subscribedUserId === userId) return;

    // If switching accounts, tear down old listener cleanly first.
    if (notificationSubscription) {
      get().unsubscribeFromNotifications();
    }

    subscribedUserId = userId;
    get().fetchNotifications(userId, { silent: false });

    // Ensure Realtime client carries the latest authenticated session JWT.
    supabase.auth.getSession().then(({ data }) => {
      if (data?.session?.access_token && typeof supabase.realtime?.setAuth === "function") {
        supabase.realtime.setAuth(data.session.access_token);
      }
    });

    notificationSubscription = watchRows(
      supabase,
      "notifications",
      "user_id",
      userId,
      ({ eventType, new: newNotif }) => {
        if (!newNotif?.id) return;
        const exists = get().notifications.some((n) => n.id === newNotif.id);
        if (eventType === "UPDATE") {
          if (exists) {
            set((state) =>
              inbox(state.notifications.map((n) => (n.id === newNotif.id ? newNotif : n))),
            );
          } else {
            get().fetchNotifications(userId, { silent: true });
          }
          return;
        }
        if (exists) return;
        set((state) => ({
          ...inbox([newNotif, ...state.notifications].slice(0, 50)),
          initializedForUser: userId,
        }));
        showLiveNotificationToast(newNotif);
        playNotificationChime();
      },
      () => get().fetchNotifications(userId, { silent: true }),
    );

    // Reconcile immediately when user returns to the tab or network reconnects, plus gentle 30s fallback.
    if (typeof window !== "undefined") {
      const onResume = () => {
        if (document.visibilityState !== "hidden" && subscribedUserId === userId) {
          get().fetchNotifications(userId, { silent: true });
        }
      };
      window.addEventListener("focus", onResume);
      window.addEventListener("online", onResume);
      document.addEventListener("visibilitychange", onResume);
      focusCleanup = () => {
        window.removeEventListener("focus", onResume);
        window.removeEventListener("online", onResume);
        document.removeEventListener("visibilitychange", onResume);
      };
      reconciliationTimer = window.setInterval(() => {
        if (document.visibilityState !== "hidden" && subscribedUserId === userId) {
          get().fetchNotifications(userId, { silent: true });
        }
      }, 30_000);
    }
  },

  unsubscribeFromNotifications: () => {
    ++request;
    subscribedUserId = null;
    if (notificationSubscription) {
      notificationSubscription();
      notificationSubscription = null;
    }
    if (reconciliationTimer) {
      clearInterval(reconciliationTimer);
      reconciliationTimer = null;
    }
    if (focusCleanup) {
      focusCleanup();
      focusCleanup = null;
    }
    set({ ...inbox([]), loading: false, initializedForUser: null });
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
      set((state) => inbox(state.notifications.map((n) => ({ ...n, read: true }))));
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
      set({ ...inbox([]) });
      toast.success("All notifications cleared");
    } catch (err) {
      console.error("deleteAll error:", err);
      toast.error("Couldn't update notifications. Please try again.");
    }
  },
}));

export default useNotificationStore;
