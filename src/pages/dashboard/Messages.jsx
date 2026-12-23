import { useT } from "../../stores/useLanguageStore";
import { safetyRequest, useSafety } from "../../lib/useSafety";
import toast from "react-hot-toast";
import ReportButton from "../../components/safety/ReportButton";
import { chatWarning } from "../../lib/safety";
import { useEffect, useState, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";

import {
  HiOutlineChat,
  HiOutlinePaperAirplane,
  HiOutlineShieldCheck,
  HiOutlineSearch,
} from "react-icons/hi";
import useAuthStore from "../../stores/useAuthStore";
import useMessageStore from "../../stores/useMessageStore";
import Spinner from "../../components/ui/Spinner";
import SEO from "../../components/ui/SEO";
import { supabase } from "../../lib/supabase";

export default function Messages() {
  const t = useT();
  const [searchParams] = useSearchParams();
  const sellerQueryId = searchParams.get("seller");
  const orderQueryId = searchParams.get("order");
  const { user } = useAuthStore();

  const {
    conversations,
    activeConversation,
    activeMessages,
    loading,
    messagesLoading,
    fetchConversations,
    fetchMessagesWithPeer,
    sendMessage,
    setActiveConversation,
    subscribeToMessages,
    unsubscribeFromMessages,
  } = useMessageStore();

  const peerId = activeConversation?.id;
  const {
    data: relationship,
    error: blockError,
    loading: checkingBlock,
    reload: refreshBlock,
  } = useSafety(peerId ? "chat_block" : null, { p_peer: peerId });
  const [blocking, setBlocking] = useState(false);
  const restricted = relationship?.blocked || relationship?.available === false;
  async function toggleBlock() {
    if (blocking || !relationship) return;
    const next = !relationship.blocked;
    if (
      next &&
      !window.confirm(
        "Block this user? This stops new direct messages and purchases in both directions. Existing orders and chat history remain available.",
      )
    )
      return;
    setBlocking(true);
    const result = await safetyRequest("chat_block", { p_peer: peerId, p_block: next });
    setBlocking(false);
    if (result.error) {
      toast.error(result.error);
      return;
    }
    toast.success(next ? "User blocked" : "User unblocked");
    refreshBlock();
  }

  const [drafts, setDrafts] = useState({});
  const [sending, setSending] = useState(false);
  const peerKey = [user?.id, peerId, activeConversation?.orderId].join(":");
  const messageText = drafts[peerKey] || "";
  const warning = chatWarning(messageText);
  const [searchQuery, setSearchQuery] = useState("");
  const messagesEndRef = useRef(null);

  useEffect(() => {
    if (user?.id) {
      fetchConversations(user.id);
      subscribeToMessages(user.id);
    }
    return () => {
      unsubscribeFromMessages();
    };
  }, [user?.id, fetchConversations, subscribeToMessages, unsubscribeFromMessages]);

  // Handle direct query from ListingDetail (e.g. ?seller=uuid)
  useEffect(() => {
    let current = true;
    if (sellerQueryId && user?.id && sellerQueryId !== user.id) {
      supabase
        .from("profiles")
        .select("id, username, avatar_url, verified_seller")
        .eq("id", sellerQueryId)
        .single()
        .then(async ({ data }) => {
          if (current && data) {
            if (orderQueryId) {
              const { data: order } = await supabase
                .from("orders")
                .select("id,listing_id")
                .eq("buyer_id", user.id)
                .eq("seller_id", data.id)
                .eq("id", orderQueryId)
                .maybeSingle();
              if (!current) return;
              if (!order) {
                toast.error("Couldn't open this order chat.");
                return;
              }
              setActiveConversation({
                ...data,
                orderId: order.id,
                listingId: order.listing_id,
              });
            } else setActiveConversation(data);
            fetchMessagesWithPeer(user.id, data.id);
          }
        });
    }
    return () => {
      current = false;
    };
  }, [sellerQueryId, orderQueryId, user?.id, fetchMessagesWithPeer, setActiveConversation]);

  // Scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeMessages]);

  const handleSelectPeer = (peer) => {
    setActiveConversation(peer);
    fetchMessagesWithPeer(user.id, peer.id);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (
      restricted ||
      checkingBlock ||
      blocking ||
      sending ||
      !messageText.trim() ||
      !activeConversation ||
      !user
    )
      return;
    const textToSend = messageText;
    setSending(true);

    const sent = await sendMessage({
      senderId: user.id,
      receiverId: activeConversation.id,
      orderId: activeConversation.orderId,
      listingId: activeConversation.listingId,
      content: textToSend,
    });
    setSending(false);
    if (!sent) refreshBlock();
    if (sent)
      setDrafts((old) => (old[peerKey] === textToSend ? { ...old, [peerKey]: "" } : old));
  };

  const filteredConversations = conversations.filter((c) =>
    c.peer?.username?.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <>
      <SEO title="Messages | Arcane Bazaar" />
      <div className="space-y-4">
        <h1 className="text-2xl font-display font-extrabold text-white">{t("Messages")}</h1>

        <div className="bg-[#18171E] border border-[#2A2932] rounded-2xl h-[calc(100vh-220px)] min-h-[500px] flex overflow-hidden shadow-2xl">
          {/* ================= LEFT COLUMN: CONVERSATION LIST ================= */}
          <div
            className={
              (activeConversation ? "hidden sm:flex " : "flex ") +
              "w-full sm:w-72 shrink-0 border-r border-[#2A2932] flex-col bg-[#141319]/60"
            }
          >
            {/* Search Input */}
            <div className="p-3 border-b border-[#2A2932]">
              <div className="relative">
                <HiOutlineSearch className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("Search chats")}
                  className="w-full bg-[#18171E] border border-[#2A2932] rounded-xl py-2 pl-9 pr-3 text-xs text-white placeholder:text-white outline-none focus:border-arcane-gold/50"
                />
              </div>
            </div>

            {/* Thread List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {loading ? (
                <div className="py-12 flex justify-center">
                  <Spinner size="md" />
                </div>
              ) : filteredConversations.length === 0 ? (
                <div className="py-12 text-center text-white text-xs">
                  No conversations found
                </div>
              ) : (
                filteredConversations.map(({ peer, lastMessage, unreadCount }) => {
                  const isSelected = activeConversation?.id === peer.id;
                  return (
                    <button
                      key={peer.id}
                      onClick={() => handleSelectPeer(peer)}
                      className={`w-full flex items-center gap-3 p-3 rounded-xl text-left transition-all ${
                        isSelected
                          ? "bg-arcane-gold/15 border border-arcane-gold/30"
                          : "hover:bg-[#1E1D24] border border-transparent"
                      }`}
                    >
                      <div className="relative w-10 h-10 rounded-full bg-[#1E1D24] flex items-center justify-center font-bold text-arcane-gold flex-shrink-0 overflow-hidden">
                        {peer.avatar_url ? (
                          <img
                            src={peer.avatar_url}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          peer.username?.charAt(0).toUpperCase() || "U"
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-white truncate">
                            {peer.username}
                          </span>
                          {lastMessage?.created_at && (
                            <span className="text-[10px] text-gray-500">
                              {new Date(lastMessage.created_at).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-text-muted truncate mt-0.5">
                          {lastMessage?.content || "Start conversation"}
                        </p>
                      </div>

                      {unreadCount > 0 && (
                        <span className="w-4 h-4 rounded-full bg-arcane-gold text-[#141319] text-[10px] flex items-center justify-center font-bold">
                          {unreadCount}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* ================= RIGHT COLUMN: ACTIVE CHAT ================= */}
          <div
            className={
              (activeConversation ? "flex " : "hidden sm:flex ") +
              "min-w-0 flex-1 flex-col bg-[#18171E]"
            }
          >
            {activeConversation ? (
              <>
                <button
                  className="sm:hidden px-4 py-2 text-left text-sm text-amber-300"
                  onClick={() => setActiveConversation(null)}
                >
                  &larr; All conversations
                </button>
                {/* Active Header */}
                <div className="p-3.5 border-b border-[#2A2932] flex items-center justify-between bg-[#141319]/40">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#1E1D24] flex items-center justify-center font-bold text-arcane-gold overflow-hidden">
                      {activeConversation.avatar_url ? (
                        <img
                          src={activeConversation.avatar_url}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        activeConversation.username?.charAt(0).toUpperCase() || "U"
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-bold text-white">
                          {activeConversation.username}
                        </span>
                        {activeConversation.verified_seller && (
                          <HiOutlineShieldCheck
                            className="w-4 h-4 text-blue-400"
                            title="Verified Merchant"
                          />
                        )}
                      </div>
                      {activeConversation.orderId && (
                        <p className="text-xs text-arcane-gold">
                          Order #{activeConversation.orderId.slice(0, 8)}
                        </p>
                      )}
                      <Link to="/safety" className="text-xs text-amber-300">
                        Trading safely &rarr;
                      </Link>
                    </div>
                  </div>
                  {relationship && (
                    <button
                      disabled={blocking}
                      onClick={toggleBlock}
                      className="text-xs text-rose-300 px-2 py-2"
                    >
                      {relationship.blocked ? "Unblock" : "Block"}
                    </button>
                  )}
                </div>

                {/* Message Stream */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {messagesLoading ? (
                    <div className="py-12 flex justify-center">
                      <Spinner size="md" />
                    </div>
                  ) : activeMessages.length === 0 ? (
                    <div className="py-20 text-center text-text-muted text-xs">
                      Send a message to start trading safely.
                    </div>
                  ) : (
                    activeMessages.map((msg) => {
                      const isMe = msg.sender_id === user?.id;
                      const risk = !isMe && chatWarning(msg.content);
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isMe ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm leading-relaxed shadow-md ${
                              isMe
                                ? "bg-arcane-gold text-[#141319] font-medium rounded-tr-none"
                                : "bg-[#1E1D24] border border-[#2A2932] text-white rounded-tl-none"
                            }`}
                          >
                            <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                            {risk && (
                              <p className="mt-3 rounded-lg bg-amber-300/10 text-xs text-amber-200 p-2">
                                {risk}
                              </p>
                            )}
                            {!isMe && (
                              <ReportButton
                                kind="message"
                                target={msg.id}
                                owner={msg.sender_id}
                                label={activeConversation.username}
                              />
                            )}
                            <span
                              className={`block text-[9px] mt-1 text-right ${
                                isMe ? "text-[#141319]/70" : "text-gray-400"
                              }`}
                            >
                              {new Date(msg.created_at).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {warning && !restricted && (
                  <p
                    className="bg-amber-300/10 px-4 py-2 text-amber-200 text-xs"
                    role="status"
                  >
                    {warning}
                  </p>
                )}
                {blockError && (
                  <button className="text-xs text-amber-200 py-2" onClick={refreshBlock}>
                    Block controls unavailable. Retry
                  </button>
                )}
                {restricted ? (
                  <div className="p-4 text-sm text-text-secondary border-t border-white/10">
                    {relationship.blocked
                      ? "You blocked this user. Your chat history is still available."
                      : "Messaging is unavailable for this conversation."}
                  </div>
                ) : (
                  <form
                    onSubmit={handleSend}
                    className="p-3 border-t border-[#2A2932] bg-[#141319]/50 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={messageText}
                      onChange={(e) => {
                        const text = e.target.value;
                        setDrafts((old) => ({ ...old, [peerKey]: text }));
                      }}
                      placeholder={t("Type your message")}
                      className="min-w-0 flex-1 bg-[#18171E] border border-[#2A2932] rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-gray-500 outline-none focus:border-arcane-gold/50"
                    />
                    <button
                      type="submit"
                      aria-label="Send message"
                      disabled={checkingBlock || blocking || sending || !messageText.trim()}
                      className="p-2.5 bg-arcane-gold hover:bg-arcane-gold/90 disabled:opacity-40 text-[#141319] font-bold rounded-xl transition-all shadow-md"
                    >
                      <HiOutlinePaperAirplane className="w-5 h-5 rotate-90" />
                    </button>
                  </form>
                )}
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-text-muted">
                <div className="w-16 h-16 rounded-2xl bg-[#1E1D24] flex items-center justify-center mb-3 text-arcane-gold">
                  <HiOutlineChat className="w-8 h-8" />
                </div>
                <h3 className="text-base font-bold text-white mb-1">Your Trade Messages</h3>
                <p className="text-xs max-w-sm">
                  Select a chat from the sidebar or click "Chat Seller" on any listing to
                  start a conversation.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
