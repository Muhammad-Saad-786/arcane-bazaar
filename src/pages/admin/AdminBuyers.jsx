import { useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Ban, KeyRound, ShieldAlert, Users, Wallet } from "lucide-react";
import { adminGet, adminPost, fmtDate, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  ConfirmDialog,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

export default function AdminBuyers() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("buyers", {}, reloadToken);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [noteBody, setNoteBody] = useState("");
  const [confirmState, setConfirmState] = useState(null);
  const [busy, setBusy] = useState(false);

  const buyers = data?.buyers || [];

  useEffect(() => {
    if (!selected?.id) return;
    let active = true;
    adminGet("buyers", { userId: selected.id })
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selected?.id]);

  async function runAction(action, reason = "", extra = {}) {
    if (!selected) return;
    setBusy(true);
    try {
      await adminPost("buyers", { action, userId: selected.id, reason, ...extra });
      toast.success("Buyer account updated.");
      setConfirmState(null);
      reload();
      if (action === "add_note") setNoteBody("");
    } catch (err) {
      toast.error(err?.message || "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Buyer Management"
        subtitle="Inspect user profiles, wallets, login devices, risk scores, warnings, and restrictions."
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Total Accounts" value={buyers.length} icon={Users} />
        <StatCard
          label="High Risk (>=50)"
          value={buyers.filter((b) => b.risk_score >= 50).length}
          icon={ShieldAlert}
          tone="danger"
        />
        <StatCard
          label="Suspended / Blacklisted"
          value={buyers.filter((b) => b.banned || b.controls?.blacklisted).length}
          icon={Ban}
          tone="warning"
        />
        <StatCard
          label="Combined Live Balance"
          value={fmtUsd(buyers.reduce((s, b) => s + Number(b.wallet?.balance || 0), 0))}
          icon={Wallet}
          tone="info"
        />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <DataTable
          tableId="buyers"
          rows={buyers}
          exportFilename="buyers.csv"
          searchPlaceholder="Search username, email, ID, region..."
          searchFields={["username", "email", "id", "region"]}
          filters={[
            {
              key: "status",
              label: "Status",
              options: [
                { value: "active", label: "Active" },
                { value: "banned", label: "Suspended" },
                { value: "blacklisted", label: "Blacklisted" },
                { value: "high_risk", label: "High Risk" },
              ],
              match: (r, v) =>
                v === "active"
                  ? !r.banned
                  : v === "banned"
                    ? Boolean(r.banned)
                    : v === "blacklisted"
                      ? Boolean(r.controls?.blacklisted)
                      : r.risk_score >= 50,
            },
          ]}
          onRowClick={(row) => {
            setDetail(null);
            setSelected(row);
          }}
          columns={[
            {
              key: "username",
              label: "User",
              render: (r) => (
                <div>
                  <p className="font-medium">{r.username || "Unnamed"}</p>
                  <p className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>
                    {r.email}
                  </p>
                </div>
              ),
            },
            {
              key: "role",
              label: "Role",
              render: (r) => <StatusBadge value={r.verified_seller ? "seller" : r.role} />,
            },
            {
              key: "wallet",
              label: "Wallet (Live / SB)",
              numeric: true,
              sortValue: (r) => Number(r.wallet?.balance || 0),
              render: (r) => (
                <span>
                  {fmtUsd(r.wallet?.balance)}{" "}
                  <span style={{ color: "var(--adm-text-3)" }}>
                    / {fmtUsd(r.wallet?.sandbox_balance)}
                  </span>
                </span>
              ),
              exportValue: (r) => Number(r.wallet?.balance || 0),
            },
            {
              key: "spent",
              label: "Orders / Spent",
              numeric: true,
              sortValue: (r) => r.stats.spent,
              render: (r) => `${r.stats.orders} · ${fmtUsd(r.stats.spent)}`,
            },
            {
              key: "risk_score",
              label: "Risk",
              numeric: true,
              render: (r) => (
                <StatusBadge
                  value={`${r.risk_score}`}
                  tone={r.risk_score >= 60 ? "danger" : r.risk_score >= 30 ? "warning" : "success"}
                />
              ),
            },
            {
              key: "banned",
              label: "State",
              render: (r) => (
                <StatusBadge
                  value={r.controls?.blacklisted ? "blacklisted" : r.banned ? "suspended" : "active"}
                />
              ),
            },
            {
              key: "created_at",
              label: "Joined",
              render: (r) => fmtDate(r.created_at),
            },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        title={selected?.username || selected?.email || "Buyer"}
        subtitle={`${selected?.email || ""} · ID ${selected?.id || ""}`}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            <div className="grid grid-cols-3 gap-2.5">
              <StatCard label="Live Balance" value={fmtUsd(selected.wallet?.balance)} />
              <StatCard label="Sandbox" value={fmtUsd(selected.wallet?.sandbox_balance)} />
              <StatCard label="Risk Score" value={`${selected.risk_score}/100`} tone={selected.risk_score >= 50 ? "danger" : "success"} />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="adm-btn"
                onClick={() =>
                  setConfirmState({
                    action: "warn",
                    title: "Send Account Warning",
                    description: "Issues a formal warning notification and increments the account warning counter.",
                    confirmLabel: "Send Warning",
                  })
                }
              >
                Warn ({selected.controls?.warnings_count || 0})
              </button>
              <button
                type="button"
                className={`adm-btn ${selected.banned ? "" : "adm-btn-danger"}`}
                onClick={() =>
                  setConfirmState({
                    action: selected.banned ? "unsuspend" : "suspend",
                    title: selected.banned ? "Reinstate Account" : "Suspend Account",
                    description: "This action is recorded in the immutable audit log and notifies the user.",
                    confirmLabel: selected.banned ? "Reinstate" : "Suspend Account",
                    danger: !selected.banned,
                  })
                }
              >
                {selected.banned ? "Reinstate" : "Suspend"}
              </button>
              <button
                type="button"
                className="adm-btn adm-btn-danger"
                onClick={() =>
                  setConfirmState({
                    action: selected.controls?.blacklisted ? "unblacklist" : "blacklist",
                    title: selected.controls?.blacklisted ? "Remove from Blacklist" : "Blacklist User",
                    description: "Blacklisting marks the account permanently high-risk and suspends trading.",
                    confirmLabel: selected.controls?.blacklisted ? "Remove Blacklist" : "Blacklist",
                    danger: true,
                  })
                }
              >
                {selected.controls?.blacklisted ? "Unblacklist" : "Blacklist"}
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={busy}
                onClick={() => runAction("recovery_reset", "Admin account recovery assistance")}
              >
                <KeyRound size={13} /> Recovery Link
              </button>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: "var(--adm-text-3)" }}>
                Recent Login Devices
              </h3>
              {(selected.recent_logins || []).length === 0 ? (
                <p className="text-xs" style={{ color: "var(--adm-text-3)" }}>No recorded sign-ins.</p>
              ) : (
                <div className="space-y-1.5 text-xs">
                  {selected.recent_logins.map((l) => (
                    <div key={l.session_id} className="flex justify-between p-2 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
                      <span>{l.device} {l.unfamiliar ? "(Unfamiliar)" : ""}</span>
                      <span style={{ color: "var(--adm-text-3)" }}>{fmtDate(l.started)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: "var(--adm-text-3)" }}>
                Purchase & Ledger History
              </h3>
              {!detail ? (
                <p className="text-xs" style={{ color: "var(--adm-text-3)" }}>Loading history...</p>
              ) : (
                <div className="space-y-1.5 text-xs max-h-48 overflow-y-auto">
                  {(detail.orders || []).slice(0, 12).map((o) => (
                    <div key={o.id} className="flex justify-between p-2 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
                      <span className="font-mono">#{o.id.slice(0, 8)} · {o.payment_method} ({o.payment_mode})</span>
                      <span>{fmtUsd(o.amount)} · <StatusBadge value={o.status} /></span>
                    </div>
                  ))}
                  {detail.orders?.length === 0 && (
                    <p style={{ color: "var(--adm-text-3)" }}>No orders placed yet.</p>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--adm-text-3)" }}>
                Internal Admin Notes
              </h3>
              <div className="flex gap-2">
                <input
                  className="adm-input flex-1"
                  placeholder="Add private staff note..."
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                />
                <button
                  type="button"
                  className="adm-btn adm-btn-primary"
                  disabled={busy || noteBody.trim().length < 3}
                  onClick={() => runAction("add_note", "", { note: noteBody })}
                >
                  Save
                </button>
              </div>
              {(selected.notes || []).map((n) => (
                <div key={n.id} className="p-2.5 rounded-lg text-xs" style={{ background: "var(--adm-elevated)" }}>
                  <p>{n.body}</p>
                  <p className="text-[10px] mt-1" style={{ color: "var(--adm-text-3)" }}>{fmtDate(n.created_at)}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </DetailDrawer>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        description={confirmState?.description}
        confirmLabel={confirmState?.confirmLabel}
        danger={confirmState?.danger}
        busy={busy}
        onCancel={() => setConfirmState(null)}
        onConfirm={(reason) =>
          runAction(confirmState.action, reason, confirmState.action === "warn" ? { warningMessage: reason } : {})
        }
      />
    </div>
  );
}
