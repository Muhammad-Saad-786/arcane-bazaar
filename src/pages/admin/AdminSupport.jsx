import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { AlertCircle, CheckCircle2, Headphones, MessageSquare, Sparkles } from "lucide-react";
import { adminPost, fmtDate, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminSupport() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("support", {}, reloadToken);
  const [tab, setTab] = useState("tickets");
  const [selected, setSelected] = useState(null);
  const [replyText, setReplyText] = useState("");
  const [replyStatus, setReplyStatus] = useState("completed");
  const [internalNote, setInternalNote] = useState("");
  const [feedbackTarget, setFeedbackTarget] = useState(null);
  const [feedbackReply, setFeedbackReply] = useState("");
  const [busy, setBusy] = useState(false);

  const tickets = data?.tickets || [];
  const feedback = data?.feedback || [];
  const canned = data?.cannedResponses || [];
  const staffMembers = data?.staffMembers || [];

  const openTickets = tickets.filter((t) => !["completed", "resolved", "closed"].includes(t.status)).length;
  const escalatedCount = tickets.filter((t) => t.assignment?.escalated || t.priority === "urgent").length;
  const resolvedCount = tickets.filter((t) => ["completed", "resolved", "closed"].includes(t.status)).length;

  async function assignTicket(updates) {
    if (!selected) return;
    setBusy(true);
    try {
      await adminPost("support", { action: "assign_ticket", ticketId: selected.id, ...updates });
      toast.success("Ticket assignment updated.");
      reload();
    } catch (err) {
      toast.error(err?.message || "Assignment failed.");
    } finally {
      setBusy(false);
    }
  }

  async function sendTicketReply(e) {
    e.preventDefault();
    if (!selected || replyText.trim().length < 5) return;
    setBusy(true);
    try {
      await adminPost("support", {
        action: "reply_ticket",
        ticketId: selected.id,
        reply: replyText.trim(),
        status: replyStatus,
      });
      toast.success("Reply sent and customer notified instantly.");
      setReplyText("");
      setSelected(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Could not send reply.");
    } finally {
      setBusy(false);
    }
  }

  async function saveInternalNote(e) {
    e.preventDefault();
    if (!selected || !internalNote.trim()) return;
    setBusy(true);
    try {
      await adminPost("support", { action: "add_note", ticketId: selected.id, note: internalNote.trim() });
      toast.success("Internal staff note added.");
      setInternalNote("");
      reload();
    } catch (err) {
      toast.error(err?.message || "Could not save note.");
    } finally {
      setBusy(false);
    }
  }

  async function sendFeedbackReply(e) {
    e.preventDefault();
    if (!feedbackTarget || !feedbackReply.trim()) return;
    setBusy(true);
    try {
      await adminPost("support", {
        action: "reply_feedback",
        feedbackId: feedbackTarget.id,
        reply: feedbackReply.trim(),
        status: "reviewed",
      });
      toast.success("Feedback response saved.");
      setFeedbackTarget(null);
      setFeedbackReply("");
      reload();
    } catch (err) {
      toast.error(err?.message || "Could not save response.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customer Support Center"
        subtitle="Manage support tickets, priority escalations, internal staff notes, canned responses, and AI-assisted reply drafts."
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Open Tickets" value={openTickets} icon={Headphones} tone={openTickets ? "warning" : "success"} />
        <StatCard label="Urgent / Escalated" value={escalatedCount} icon={AlertCircle} tone={escalatedCount ? "danger" : "neutral"} />
        <StatCard label="Resolved Tickets" value={resolvedCount} icon={CheckCircle2} tone="success" />
        <StatCard label="User Feedback" value={feedback.length} icon={MessageSquare} tone="info" />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "tickets", label: "Support Tickets", count: openTickets },
          { key: "feedback", label: "Customer Feedback", count: feedback.length },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "tickets" ? (
        <DataTable
          tableId="support-tickets"
          rows={tickets}
          exportFilename="support-tickets.csv"
          searchPlaceholder="Search ticket ID, user, category, message..."
          searchFields={["ticket_id", "username", "email", "category", "summary", "message"]}
          filters={[
            {
              key: "status",
              label: "Status",
              options: [
                { value: "pending", label: "Pending" },
                { value: "processing", label: "Processing" },
                { value: "completed", label: "Completed" },
                { value: "failed", label: "Failed" },
              ],
            },
            {
              key: "priority",
              label: "Priority",
              options: [
                { value: "urgent", label: "Urgent" },
                { value: "high", label: "High" },
                { value: "normal", label: "Normal" },
                { value: "low", label: "Low" },
              ],
            },
          ]}
          onRowClick={(r) => {
            setSelected(r);
            setReplyText(r.reply || "");
            setReplyStatus("completed");
          }}
          columns={[
            { key: "ticket_id", label: "Ticket", render: (r) => <span className="font-mono text-xs">{r.ticket_id || `#${String(r.id).slice(0, 8)}`}</span> },
            { key: "username", label: "Customer" },
            { key: "category", label: "Category", render: (r) => <StatusBadge value={r.category || "general"} /> },
            { key: "summary", label: "Subject", render: (r) => <span className="truncate max-w-[240px] block">{r.summary || r.message || "—"}</span> },
            { key: "priority", label: "Priority", render: (r) => <StatusBadge value={r.assignment?.escalated ? "urgent" : r.priority || "normal"} /> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status || "open"} /> },
            { key: "created_at", label: "Created", render: (r) => fmtDate(r.created_at) },
          ]}
        />
      ) : (
        <DataTable
          tableId="support-feedback"
          rows={feedback}
          exportFilename="customer-feedback.csv"
          searchPlaceholder="Search feedback subject, text, user, category..."
          searchFields={["username", "category", "subject", "message"]}
          onRowClick={(r) => {
            setFeedbackTarget(r);
            setFeedbackReply(r.admin_response || "");
          }}
          columns={[
            { key: "created_at", label: "Date", render: (r) => fmtDate(r.created_at) },
            { key: "username", label: "User" },
            { key: "category", label: "Category", render: (r) => <StatusBadge value={r.category || "general"} /> },
            { key: "rating", label: "CSAT", numeric: true, render: (r) => (r.rating ? `${r.rating} / 5` : "—") },
            { key: "subject", label: "Feedback", render: (r) => <span className="truncate max-w-xs block">{r.subject ? `${r.subject} — ${r.message || ""}` : r.message || "—"}</span> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status || "open"} /> },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        title={selected ? `Ticket ${selected.ticket_id || `#${String(selected.id).slice(0, 8)}`}` : "Ticket"}
        subtitle={selected ? `${selected.username} (${selected.email || "no email"}) · ${selected.category || "general"}` : ""}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <select
                className="adm-select"
                value={selected.assignment?.assigned_to || ""}
                onChange={(e) => assignTicket({ assignedTo: e.target.value, priority: selected.priority || "normal" })}
              >
                <option value="">Assign staff…</option>
                {staffMembers.map((s) => (
                  <option key={s.id} value={s.id}>{s.username}</option>
                ))}
              </select>
              <select
                className="adm-select"
                value={selected.priority || "normal"}
                onChange={(e) => assignTicket({ assignedTo: selected.assignment?.assigned_to || "", priority: e.target.value })}
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => assignTicket({ assignedTo: selected.assignment?.assigned_to || "", priority: "urgent", escalated: !selected.assignment?.escalated })}
              >
                {selected.assignment?.escalated ? "Unescalate" : "Escalate"}
              </button>
            </div>

            <div className="p-3 rounded-lg space-y-1.5" style={{ background: "var(--adm-elevated)" }}>
              <div className="flex justify-between text-[11px]" style={{ color: "var(--adm-text-3)" }}>
                <span>Customer Message</span>
                <span>{fmtDate(selected.created_at)}</span>
              </div>
              {selected.summary && <p className="font-semibold">{selected.summary}</p>}
              <p className="whitespace-pre-wrap leading-relaxed" style={{ color: "var(--adm-text-2)" }}>
                {selected.message || selected.summary}
              </p>
            </div>

            <form onSubmit={sendTicketReply} className="space-y-2.5 pt-2" style={{ borderTop: "1px solid var(--adm-border)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">Customer Reply</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    className="adm-btn text-[11px] py-1 px-2"
                    onClick={() => setReplyText(selected.suggested_reply || "")}
                  >
                    <Sparkles size={12} /> Insert AI Draft
                  </button>
                  <select
                    className="adm-select text-[11px] py-1"
                    value=""
                    onChange={(e) => e.target.value && setReplyText(e.target.value)}
                  >
                    <option value="">Canned response…</option>
                    {canned.map((c, idx) => (
                      <option key={idx} value={c}>{c.slice(0, 60)}…</option>
                    ))}
                  </select>
                </div>
              </div>
              <textarea
                rows={4}
                className="adm-textarea w-full"
                placeholder="Write a clear response (sent immediately via live notification)..."
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
              />
              <div className="flex items-center justify-between gap-2">
                <select className="adm-select" value={replyStatus} onChange={(e) => setReplyStatus(e.target.value)}>
                  <option value="completed">Mark Resolved (Completed)</option>
                  <option value="processing">In Progress (Processing)</option>
                  <option value="pending">Keep Pending</option>
                </select>
                <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || replyText.trim().length < 5}>
                  {busy ? "Sending..." : "Send Reply"}
                </button>
              </div>
            </form>

            <div className="space-y-2 pt-3" style={{ borderTop: "1px solid var(--adm-border)" }}>
              <p className="font-semibold">Internal Staff Notes ({selected.notes?.length || 0})</p>
              {(selected.notes || []).map((n) => (
                <div key={n.id} className="p-2.5 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
                  <p>{n.body}</p>
                  <span className="text-[10px]" style={{ color: "var(--adm-text-3)" }}>{fmtDate(n.created_at)}</span>
                </div>
              ))}
              <form onSubmit={saveInternalNote} className="flex gap-2">
                <input
                  className="adm-input flex-1"
                  placeholder="Add private staff note (not visible to customer)..."
                  value={internalNote}
                  onChange={(e) => setInternalNote(e.target.value)}
                />
                <button type="submit" className="adm-btn" disabled={busy || !internalNote.trim()}>
                  Add Note
                </button>
              </form>
            </div>
          </div>
        )}
      </DetailDrawer>

      <DetailDrawer
        open={Boolean(feedbackTarget)}
        title="Customer Feedback"
        subtitle={feedbackTarget ? `${feedbackTarget.username} · ${fmtDate(feedbackTarget.created_at)}` : ""}
        onClose={() => setFeedbackTarget(null)}
      >
        {feedbackTarget && (
          <form onSubmit={sendFeedbackReply} className="space-y-4 text-xs">
            <div className="p-3 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
              <p className="whitespace-pre-wrap">{feedbackTarget.message || feedbackTarget.title}</p>
            </div>
            <label className="block space-y-1">
              <span>Admin Response</span>
              <textarea
                rows={4}
                className="adm-textarea w-full"
                value={feedbackReply}
                onChange={(e) => setFeedbackReply(e.target.value)}
              />
            </label>
            <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || !feedbackReply.trim()}>
              Save Response
            </button>
          </form>
        )}
      </DetailDrawer>
    </div>
  );
}
