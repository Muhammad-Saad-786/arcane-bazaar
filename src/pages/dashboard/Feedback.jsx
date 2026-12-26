import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Package as LPackage,
  ThumbsUp as LThumbsUp,
  ThumbsDown as LThumbsDown,
  Star as LStar,
  Send as LSend,
} from "lucide-react";
import toast from "react-hot-toast";
import { useT } from "../../stores/useLanguageStore";
import { supabase } from "../../lib/supabase";
import useAuthStore from "../../stores/useAuthStore";
import GlassCard from "../../components/ui/GlassCard";
import Button from "../../components/ui/Button";
import Spinner from "../../components/ui/Spinner";
import SEO from "../../components/ui/SEO";
import emptyFeedbackImage from "/public/icons/pages/empty-orders.png";

export default function Feedback() {
  const t = useT();
  const { user } = useAuthStore();
  const [section, setSection] = useState("received");
  const [received, setReceived] = useState([]);
  const [written, setWritten] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ subject: "", category: "general", rating: 5, message: "" });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    async function load() {
      const [recRes, wrtRes, fbRes] = await Promise.all([
        supabase
          .from("reviews")
          .select("*, reviewer:profiles!reviews_reviewer_id_fkey(username, avatar_url), listing:listings(title, game:games(name))")
          .eq("seller_id", user.id)
          .neq("moderation_status", "removed")
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("reviews")
          .select("*, seller:profiles!reviews_seller_id_fkey(username, avatar_url), listing:listings(title, game:games(name))")
          .eq("reviewer_id", user.id)
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("feedback")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(20),
      ]);
      if (!active) return;
      setReceived(recRes.data || []);
      setWritten(wrtRes.data || []);
      setSubmissions(fbRes.data || []);
      setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, [user?.id]);

  const positive = received.filter((r) => r.rating >= 4).length;
  const negative = received.filter((r) => r.rating <= 2).length;
  const score = received.length ? Math.round((positive / received.length) * 100) : 0;

  async function submitPlatformFeedback(e) {
    e.preventDefault();
    if (!user?.id) return;
    if (form.subject.trim().length < 3 || form.message.trim().length < 10) {
      toast.error("Please enter a subject (3+ chars) and message (10+ chars).");
      return;
    }
    setSubmitting(true);
    const { data, error } = await supabase
      .from("feedback")
      .insert({
        user_id: user.id,
        subject: form.subject.trim().slice(0, 150),
        category: form.category,
        rating: Number(form.rating),
        message: form.message.trim().slice(0, 1500),
        status: "open",
      })
      .select("*")
      .single();
    setSubmitting(false);
    if (error) {
      toast.error(error.message || "Could not submit feedback.");
      return;
    }
    toast.success("Thank you! Your feedback was sent to the Zaza Store team.");
    setSubmissions((prev) => [data, ...prev]);
    setForm({ subject: "", category: "general", rating: 5, message: "" });
  }

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-6 max-w-full mx-auto">
      <SEO title="Feedback & Reviews" />

      <div>
        <h1 className="text-2xl font-display font-extrabold text-white">{t("Feedback")}</h1>
        <p className="text-text-muted text-sm mt-1">
          View order reviews received, reviews you wrote, or share feedback directly with Zaza Store.
        </p>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {[
          { label: "Reviews Received", value: received.length, icon: LPackage, color: "text-blue-400" },
          { label: "Positive (4–5★)", value: positive, icon: LThumbsUp, color: "text-green-400" },
          { label: "Negative (1–2★)", value: negative, icon: LThumbsDown, color: "text-red-400" },
          { label: "Feedback Score", value: `${score}%`, icon: LStar, color: "text-arcane-gold" },
        ].map((stat) => {
          const Icon = stat.icon;
          return (
            <GlassCard key={stat.label} className="p-4 text-center">
              <div className="text-zinc-400 mb-1">
                <Icon aria-hidden="true" size={18} className="inline-block" />
              </div>
              <div className={`text-xl font-extrabold ${stat.color}`}>{stat.value}</div>
              <div className="text-text-secondary text-xs mt-1">{stat.label}</div>
            </GlassCard>
          );
        })}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-arcane-border pb-2">
        {[
          { id: "received", label: `Received (${received.length})` },
          { id: "written", label: `Reviews Written (${written.length})` },
          { id: "platform", label: `Store Feedback (${submissions.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSection(tab.id)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              section === tab.id
                ? "bg-arcane-gold text-[#141319]"
                : "text-text-secondary hover:text-white bg-arcane-surface"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-20 items-center">
          <Spinner size="lg" />
        </div>
      ) : section === "platform" ? (
        <div className="grid lg:grid-cols-2 gap-6">
          <GlassCard className="p-6">
            <h2 className="text-lg font-semibold text-white mb-4">Send Feedback to Zaza Store</h2>
            <form onSubmit={submitPlatformFeedback} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs text-text-secondary mb-1.5">Subject</label>
                <input
                  required
                  value={form.subject}
                  onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                  placeholder="Feature request, checkout experience, bug report..."
                  className="input-glass text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-text-secondary mb-1.5">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    className="input-glass text-sm"
                  >
                    <option value="general">General</option>
                    <option value="checkout">Checkout & Payments</option>
                    <option value="feature">Feature Idea</option>
                    <option value="bug">Bug Report</option>
                    <option value="seller">Seller Experience</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-text-secondary mb-1.5">Experience Rating</label>
                  <select
                    value={form.rating}
                    onChange={(e) => setForm((f) => ({ ...f, rating: Number(e.target.value) }))}
                    className="input-glass text-sm"
                  >
                    {[5, 4, 3, 2, 1].map((r) => (
                      <option key={r} value={r}>
                        {r} / 5 Stars
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs text-text-secondary mb-1.5">Details</label>
                <textarea
                  required
                  rows={4}
                  value={form.message}
                  onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
                  placeholder="Share details so our team can improve Zaza Store..."
                  className="input-glass text-sm resize-none"
                />
              </div>
              <Button type="submit" variant="gold" disabled={submitting} className="w-full justify-center">
                <LSend size={15} /> {submitting ? "Sending..." : "Submit Feedback"}
              </Button>
            </form>
          </GlassCard>

          <GlassCard className="p-6">
            <h2 className="text-lg font-semibold text-white mb-4">Your Submissions</h2>
            {submissions.length === 0 ? (
              <p className="text-text-muted text-sm text-center py-8">No feedback submitted yet.</p>
            ) : (
              <div className="space-y-3">
                {submissions.map((fb) => (
                  <div key={fb.id} className="p-4 rounded-xl bg-arcane-surface border border-arcane-border space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-white">{fb.subject}</p>
                      <span className="text-xs px-2 py-0.5 rounded bg-arcane-gold/15 text-arcane-gold capitalize">
                        {fb.status}
                      </span>
                    </div>
                    <p className="text-text-secondary text-xs">{fb.message}</p>
                    {fb.admin_response && (
                      <div className="p-2.5 rounded-lg bg-success/10 border border-success/20 text-xs">
                        <strong className="text-success block mb-0.5">Staff Response:</strong>
                        <span className="text-text-primary">{fb.admin_response}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      ) : (section === "received" ? received : written).length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 px-4">
          <div className="w-32 h-32 sm:w-40 sm:h-40 mb-4">
            <img src={emptyFeedbackImage} alt="No feedback" className="w-full h-full object-contain" />
          </div>
          <h3 className="text-lg font-semibold text-white text-center">No reviews yet</h3>
          <p className="text-text-muted text-sm mt-1 text-center max-w-md">
            {section === "received"
              ? "Reviews from buyers will appear here after your completed sales."
              : "Reviews you leave on completed orders will appear here."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {(section === "received" ? received : written).map((review) => {
            const peer = section === "received" ? review.reviewer : review.seller;
            return (
              <GlassCard key={review.id} className="p-5">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-full bg-gradient-to-br from-arcane-purple to-arcane-gold flex items-center justify-center text-sm font-bold text-white overflow-hidden flex-shrink-0">
                    {peer?.avatar_url ? (
                      <img src={peer.avatar_url} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                    ) : (
                      peer?.username?.charAt(0).toUpperCase() || "?"
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <p className="text-white font-medium text-sm">
                          {section === "written" ? `For ${peer?.username || "Seller"}` : peer?.username || "Buyer"}
                        </p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <div className="flex text-arcane-gold text-sm">
                            {"★".repeat(review.rating)}
                            {"☆".repeat(5 - review.rating)}
                          </div>
                          {review.listing?.game?.name && (
                            <span className="text-xs text-text-muted">• {review.listing.game.name}</span>
                          )}
                        </div>
                      </div>
                      <span className="text-xs text-text-muted shrink-0">
                        {new Date(review.created_at).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </span>
                    </div>
                    {review.comment && <p className="text-text-secondary text-sm mt-2">{review.comment}</p>}
                    {review.listing?.title && (
                      <p className="text-text-muted text-xs mt-2">Order: {review.listing.title}</p>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
