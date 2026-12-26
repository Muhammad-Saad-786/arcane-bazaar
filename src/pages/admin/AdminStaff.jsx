import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { CheckCircle2, KeyRound, Plus, ShieldCheck, UserCog } from "lucide-react";
import { adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminStaff() {
  const { actor, reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("staff", {}, reloadToken);
  const [tab, setTab] = useState("staff");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState({ userId: "", staffRole: "support_agent", active: true, notes: "" });
  const [decisionTarget, setDecisionTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  const staffMembers = data?.staffMembers || [];
  const rolesCatalog = data?.rolesCatalog || [];
  const approvals = data?.approvals || [];
  const pendingApprovals = approvals.filter((a) => a.status === "pending").length;

  async function saveStaffRole(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("staff", {
        action: "assign_staff_role",
        userId: form.userId.trim(),
        staffRole: form.staffRole,
        active: form.active,
        notes: form.notes.trim(),
      });
      toast.success("Staff role & permissions updated.");
      setDrawerOpen(false);
      reload();
    } catch (err) {
      toast.error(err?.message || "Could not assign staff role.");
    } finally {
      setBusy(false);
    }
  }

  async function submitApprovalDecision(note) {
    if (!decisionTarget) return;
    setBusy(true);
    try {
      await adminPost("staff", {
        action: "decide_approval",
        approvalId: decisionTarget.approval.id,
        decision: decisionTarget.decision,
        note,
      });
      toast.success(
        decisionTarget.decision === "approved"
          ? "Dual-control request approved and executed."
          : "Request rejected.",
      );
      setDecisionTarget(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Approval decision failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff & Access Management"
        subtitle="10-role granular RBAC permissions, mandatory TOTP AAL2 staff verification, and dual-control financial approvals."
        actions={
          <button
            type="button"
            className="adm-btn adm-btn-primary"
            onClick={() => {
              setForm({ userId: "", staffRole: "support_agent", active: true, notes: "" });
              setDrawerOpen(true);
            }}
          >
            <Plus size={14} /> Assign Staff Role
          </button>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Active Staff" value={staffMembers.filter((s) => s.active).length} sub={`${staffMembers.length} total`} icon={UserCog} tone="info" />
        <StatCard label="RBAC Roles" value={rolesCatalog.length} sub="Least-privilege matrix" icon={KeyRound} />
        <StatCard label="Pending Approvals" value={pendingApprovals} sub="Dual-control required" icon={CheckCircle2} tone={pendingApprovals ? "warning" : "success"} />
        <StatCard label="Staff MFA Policy" value="Mandatory AAL2" sub="Enforced at API + DB" icon={ShieldCheck} tone="success" />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "staff", label: "Staff Directory", count: staffMembers.length },
          { key: "approvals", label: "Dual-Control Approvals", count: pendingApprovals },
          { key: "roles", label: "Role Permissions Matrix", count: rolesCatalog.length },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "staff" ? (
        <DataTable
          tableId="staff-members"
          rows={staffMembers.map((s) => ({ ...s, id: s.user_id }))}
          searchPlaceholder="Search username, email, role..."
          searchFields={["username", "email", "staff_role"]}
          onRowClick={(r) => {
            setForm({
              userId: r.user_id,
              staffRole: r.staff_role || "support_agent",
              active: r.active !== false,
              notes: r.notes || "",
            });
            setDrawerOpen(true);
          }}
          columns={[
            { key: "username", label: "Staff Member" },
            { key: "email", label: "Email" },
            { key: "staff_role", label: "RBAC Role", render: (r) => <StatusBadge value={r.staff_role} tone="info" /> },
            { key: "active", label: "Status", render: (r) => <StatusBadge value={r.active ? "active" : "suspended"} /> },
            { key: "last_seen", label: "Last Seen", render: (r) => fmtDate(r.last_seen) },
          ]}
        />
      ) : tab === "approvals" ? (
        <DataTable
          tableId="staff-approvals"
          rows={approvals}
          searchPlaceholder="Search action, requester, target, reason..."
          searchFields={["action_type", "requester_username", "target_username", "reason"]}
          emptyMessage="No dual-control approval requests yet."
          columns={[
            { key: "created_at", label: "Requested", render: (r) => fmtDate(r.created_at) },
            { key: "action_type", label: "Action", render: (r) => <StatusBadge value={r.action_type} /> },
            { key: "amount_usd", label: "Amount", numeric: true, render: (r) => fmtUsd(r.amount_usd) },
            { key: "payment_mode", label: "Mode", render: (r) => <StatusBadge value={r.payment_mode} /> },
            { key: "requester_username", label: "Requested By" },
            { key: "reason", label: "Justification", render: (r) => <span className="truncate max-w-[200px] block">{r.reason}</span> },
            { key: "status", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
            {
              key: "decide",
              label: "Dual-Control",
              sortable: false,
              render: (r) => {
                if (r.status !== "pending") {
                  return <span className="text-xs" style={{ color: "var(--adm-text-3)" }}>{r.approver_username || "Decided"}</span>;
                }
                const isSelf = r.requested_by === actor?.userId;
                return isSelf ? (
                  <span className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>Awaiting 2nd reviewer</span>
                ) : (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className="adm-btn adm-btn-primary text-xs py-1 px-2"
                      onClick={() => setDecisionTarget({ approval: r, decision: "approved" })}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="adm-btn adm-btn-danger text-xs py-1 px-2"
                      onClick={() => setDecisionTarget({ approval: r, decision: "rejected" })}
                    >
                      Reject
                    </button>
                  </div>
                );
              },
            },
          ]}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {rolesCatalog.map((role) => (
            <SectionCard key={role.key} title={role.label} subtitle={role.description}>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {Object.entries(role.permissions || {}).map(([mod, perms]) => {
                  const list = Array.isArray(perms) ? perms : [];
                  const hasFin = list.includes("financial");
                  const hasWrite = list.includes("write");
                  return (
                    <span
                      key={mod}
                      className="px-2 py-0.5 rounded-md font-mono"
                      style={{
                        background: hasFin
                          ? "var(--adm-danger-soft)"
                          : hasWrite
                            ? "var(--adm-accent-soft)"
                            : "var(--adm-elevated)",
                        color: hasFin
                          ? "var(--adm-danger)"
                          : hasWrite
                            ? "var(--adm-accent)"
                            : "var(--adm-text-2)",
                      }}
                    >
                      {mod === "*" ? "all modules" : mod}: {hasFin ? "R/W/Fin" : hasWrite ? "R/W" : "Read"}
                    </span>
                  );
                })}
              </div>
            </SectionCard>
          ))}
        </div>
      )}

      <DetailDrawer
        open={drawerOpen}
        title="Assign Staff RBAC Role"
        subtitle="Staff must also enroll TOTP 2FA before accessing /admin"
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={saveStaffRole} className="space-y-3.5 text-xs">
          <label className="block space-y-1">
            <span>User UUID</span>
            <input
              required
              className="adm-input w-full font-mono"
              placeholder="Paste user UUID"
              value={form.userId}
              onChange={(e) => setForm({ ...form, userId: e.target.value })}
            />
          </label>
          <label className="block space-y-1">
            <span>Staff Role</span>
            <select
              className="adm-select w-full"
              value={form.staffRole}
              onChange={(e) => setForm({ ...form, staffRole: e.target.value })}
            >
              {rolesCatalog.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label} — {r.description}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span>Assignment Notes</span>
            <input
              className="adm-input w-full"
              placeholder="Team, scope, or expiration note"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm({ ...form, active: e.target.checked })}
            />
            <span>Active staff access</span>
          </label>
          <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy}>
            {busy ? "Saving..." : "Save Staff Role"}
          </button>
        </form>
      </DetailDrawer>

      <ConfirmDialog
        key={decisionTarget ? `${decisionTarget.approval.id}:${decisionTarget.decision}` : "closed"}
        open={Boolean(decisionTarget)}
        title={
          decisionTarget?.decision === "approved"
            ? "Approve & Execute Financial Action"
            : "Reject Financial Approval Request"
        }
        description={
          decisionTarget
            ? `${decisionTarget.approval.action_type} · ${fmtUsd(decisionTarget.approval.amount_usd)} (${decisionTarget.approval.payment_mode})`
            : ""
        }
        danger={decisionTarget?.decision === "rejected"}
        requireReason
        minReasonLength={10}
        busy={busy}
        onCancel={() => setDecisionTarget(null)}
        onConfirm={submitApprovalDecision}
      />
    </div>
  );
}
