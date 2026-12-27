import { watchRows } from "../lib/realtime";
import { create } from "zustand";
import { supabase } from "../lib/supabase";
import toast from "react-hot-toast";
import useThemeStore from "./useThemeStore";

let messageSubscription = null;
let threadRequest = 0;
let conversationRequest = 0;
let session = 0;

const useMessageStore = create((set, get) => ({
  conversations: [], // Array of unique user threads
  activeConversation: null, // Current active other user profile
  activeMessages: [], // Messages for the active chat
  unreadCount: 0,
  loading: false,
  messagesLoading: false,

  // Fetch all conversation threads for current user
  fetchConversations: async (currentUserId) => {
    if (!currentUserId) return;
    const request = ++conversationRequest;
    set({ loading: true });
    try {
      const { data, error } = await supabase
        .from("messages")
        .select(
          `
            id,
            content,
            read,
            created_at,
            sender_id,
            receiver_id,
            sender:profiles!sender_id(id, username, avatar_url, verified_seller),
            receiver:profiles!receiver_id(id, username, avatar_url, verified_seller)
          `,
        )
        .or(`sender_id.eq.${currentUserId},receiver_id.eq.${currentUserId}`)
        .order("created_at", { ascending: false });

      if (error) throw error;

      if (request !== conversationRequest) return;
      // Group into unique conversations by peer user ID
      const map = new Map();
      let totalUnread = 0;

      (data || []).forEach((msg) => {
        const isMe = msg.sender_id === currentUserId;
        const peer = isMe ? msg.receiver : msg.sender;
        if (!peer) return;

        if (!isMe && !msg.read) {
          totalUnread += 1;
        }

        if (!map.has(peer.id)) {
          map.set(peer.id, {
            peer,
            lastMessage: msg,
            unreadCount: !isMe && !msg.read ? 1 : 0,
          });
        } else if (!isMe && !msg.read) {
          const existing = map.get(peer.id);
          existing.unreadCount += 1;
        }
      });

      set({
        conversations: Array.from(map.values()),
        unreadCount: totalUnread,
        loading: false,
      });
    } catch (err) {
      if (request !== conversationRequest) return;
      console.error("fetchConversations error:", err);
      set({ loading: false });
    }
  },

  // Fetch messages with a specific peer
  fetchMessagesWithPeer: async (currentUserId, peerId) => {
    if (!currentUserId || !peerId) return;
    const orderId = get().activeConversation?.orderId;
    const request = ++threadRequest;
    set({ messagesLoading: true });
    try {
      let query = supabase
        .from("messages")
        .select(
          `
            *,
            sender:profiles!sender_id(id, username, avatar_url),
            receiver:profiles!receiver_id(id, username, avatar_url)
          `,
        )
        .or(
          `and(sender_id.eq.${currentUserId},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${currentUserId})`,
        )
        .order("created_at", { ascending: true });
      if (orderId) query = query.eq("order_id", orderId);
      const { data, error } = await query;

      if (error) throw error;

      if (request !== threadRequest || get().activeConversation?.id !== peerId) return;
      const ids = new Set(data.map((m) => m.id));
      set({
        activeMessages: [...data, ...get().activeMessages.filter((m) => !ids.has(m.id))],
        messagesLoading: false,
      });

      // Leave unread messages from other orders with the same peer untouched.
      const unread = data.filter((m) => m.receiver_id === currentUserId && !m.read);
      if (unread.length) {
        const { error: readError } = await supabase
          .from("messages")
          .update({ read: true })
          .eq("receiver_id", currentUserId)
          .in(
            "id",
            unread.map((m) => m.id),
          );
        if (readError) throw readError;
      }

      if (request !== threadRequest) return;
      // Recalculate unread badge
      get().fetchConversations(currentUserId);
    } catch (err) {
      if (request !== threadRequest) return;
      console.error("fetchMessagesWithPeer error:", err);
      set({ messagesLoading: false });
    }
  },

  // Send a message
  sendMessage: async ({
    senderId,
    receiverId,
    content,
    listingId = null,
    orderId = null,
  }) => {
    const currentSession = session;
    if (!content?.trim() || !senderId || !receiverId) return false;
    try {
      const { data, error } = await supabase
        .from("messages")
        .insert([
          {
            sender_id: senderId,
            receiver_id: receiverId,
            content: content.trim(),
            ...(orderId ? { order_id: orderId } : {}),
            ...(listingId ? { listing_id: listingId } : {}),
            read: false,
          },
        ])
        .select(
          `
            *,
            sender:profiles!sender_id(id, username, avatar_url),
            receiver:profiles!receiver_id(id, username, avatar_url)
          `,
        )
        .single();

      if (error) throw error;

      if (currentSession !== session) return true;
      // Append to active chat if communicating with current peer
      const currentActive = get().activeConversation;
      if (
        currentActive?.id === receiverId &&
        (!currentActive.orderId || currentActive.orderId === data.order_id) &&
        !get().activeMessages.some((m) => m.id === data.id)
      ) {
        set((state) => ({
          activeMessages: [...state.activeMessages, data],
        }));
      }

      get().fetchConversations(senderId);
      return true;
    } catch (err) {
      console.error("sendMessage error:", err);
      toast.error("Failed to send message");
      return false;
    }
  },

  setActiveConversation: (peerProfile) => {
    ++threadRequest;
    set({ activeConversation: peerProfile, activeMessages: [], messagesLoading: false });
  },

  // Real-time subscription for incoming chat messages
  subscribeToMessages: (currentUserId) => {
    if (!currentUserId || messageSubscription) return;

    const currentSession = ++session;
    messageSubscription = watchRows(
      supabase,
      "messages",
      "receiver_id",
      currentUserId,
      async (payload) => {
        if (currentSession !== session) return;
        const newMsg = payload.new;
        const activePeer = get().activeConversation;

        // If active chat is currently open with the sender
        if (
          activePeer?.id === newMsg.sender_id &&
          (!activePeer.orderId || activePeer.orderId === newMsg.order_id)
        ) {
          if (!get().activeMessages.some((m) => m.id === newMsg.id)) {
            set((state) => ({ activeMessages: [...state.activeMessages, newMsg] }));
          }
          // Auto-mark as read
          await supabase.from("messages").update({ read: true }).eq("id", newMsg.id);
        } else {
          // Increment unread and display toast banner
          set((state) => ({ unreadCount: state.unreadCount + 1 }));
          const isLight = useThemeStore.getState().theme === "light";
          toast("You have a new message!", {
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

        if (currentSession === session) get().fetchConversations(currentUserId);
      },
      () => {
        const peer = get().activeConversation;
        if (peer) get().fetchMessagesWithPeer(currentUserId, peer.id);
        else get().fetchConversations(currentUserId);
      },
      ["INSERT"],
    );
  },

  unsubscribeFromMessages: () => {
    ++session;
    ++threadRequest;
    ++conversationRequest;
    set({
      activeMessages: [],
      activeConversation: null,
      conversations: [],
      unreadCount: 0,
      messagesLoading: false,
      loading: false,
    });
    if (messageSubscription) {
      messageSubscription();
      messageSubscription = null;
    }
  },
}));

export default useMessageStore;
