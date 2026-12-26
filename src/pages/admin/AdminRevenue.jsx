import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowDownRight, DollarSign, Download, Percent, TrendingUp } from "lucide-react";
import { adminPost, exportToCsv, fmtUsd, useAdminData } from "../../lib/adminApi";
import {
  ConfirmDialog,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
} from "../../components/admin/AdminUI";

export default function AdminRevenue() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("revenue", {}, reloadToken);
  const [draft, setDraft] = useState(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [busy, setBusy] = useState(false);

  const live = data?.live || {};
  const sandbox = data?.sandbox || {};
  const forecast = data?.forecast || {};
  const srv = data?.commissionSettings || {};

  const form = draft ?? {
    tier_new: Math.round(((srv.global_tiers?.new ?? 0.08) * 100) * 100) / 100,
    tier_experienced: Math.round(((srv.global_tiers?.experienced ?? 0.07) * 100) * 100) / 100,
    tier_professional: Math.round(((srv.global_tiers?.professional ?? 0.06) * 100) * 100) / 100,
    tier_elite: Math.round(((srv.global_tiers?.elite ?? 0.05) * 100) * 100) / 100,
    cat_account: Math.round(((srv.category_rates?.account ?? 0.08) * 100) * 100) / 100,
    cat_items: Math.round(((srv.category_rates?.items ?? 0.07) * 100) * 100) / 100,
    cat_topup: Math.round(((srv.category_rates?.topup ?? 0.06) * 100) * 100) / 100,
    cat_currency: Math.round(((srv.category_rates?.currency ?? 0.06) * 100) * 100) / 100,
    cat_boosting: Math.round(((srv.category_rates?.boosting ?? 0.08) * 100) * 100) / 100,
    buyer_service_fee_pct: srv.buyer_service_fee_pct ?? 0,
    withdrawal_fee_pct: srv.withdrawal_fee_pct ?? 0,
    promo_discount_pct: srv.promo_discount_pct ?? 0,
  };

  async function saveCommissionSettings(reason) {
    setBusy(true);
    try {
      await adminPost("revenue", {
        action: "update_commission_settings",
        reason,
        settings: {
          global_tiers: {
            new: Number(form.tier_new) / 100,
            experienced: Number(form.tier_experienced) / 100,
            professional: Number(form.tier_professional) / 100,
            elite: Number(form.tier_elite) / 100,
          },
          category_rates: {
            account: Number(form.cat_account) / 100,
            items: Number(form.cat_items) / 100,
            topup: Number(form.cat_topup) / 100,
            currency: Number(form.cat_currency) / 100,
            boosting: Number(form.cat_boosting) / 100,
          },
          buyer_service_fee_pct: Number(form.buyer_service_fee_pct),
          withdrawal_fee_pct: Number(form.withdrawal_fee_pct),
          promo_discount_pct: Number(form.promo_discount_pct),
        },
      });
      toast.success("Commission & fee configuration saved.");
      setDraft(null);
      setConfirmSave(false);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to update commission settings.");
    } finally {
      setBusy(false);
    }
  }

  function exportStatement() {
    exportToCsv("financial-statement.csv", [
      { environment: "Production (Live)", ...live, chargeback_losses: data?.chargebackLosses || 0 },
      { environment: "Sandbox (Test)", ...sandbox, chargeback_losses: 0 },
    ]);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Revenue & Commission Management"
        subtitle="Separated production vs sandbox financial statements, processing cost tracking, forecasting, and commission schedule."
        actions={
          <button type="button" className="adm-btn" onClick={exportStatement} disabled={!data}>
            <Download size={14} /> Export Financial Statement
          </button>
        }
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard label="Live Gross Revenue" value={fmtUsd(live.grossRevenue)} sub={`GMV ${fmtUsd(live.grossGmv)} · ${live.completedOrders || 0} orders`} icon={DollarSign} tone="success" />
            <StatCard label="Live Net Profit" value={fmtUsd(live.netRevenue)} sub={`Stripe est. fees ${fmtUsd(live.processingExpenses)}`} icon={TrendingUp} tone="info" />
            <StatCard label="Refunds & Chargebacks" value={fmtUsd((live.refundsTotal || 0) + (data?.chargebackLosses || 0))} sub={`Chargeback losses ${fmtUsd(data?.chargebackLosses)}`} icon={ArrowDownRight} tone="danger" />
            <StatCard label="30d Annualized Forecast" value={fmtUsd(forecast.annualProjection)} sub={`Monthly run-rate ${fmtUsd(forecast.monthlyRunRate)} · Qtr ${fmtUsd(forecast.quarterlyProjection)}`} icon={Percent} tone="warning" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SectionCard title="Production (Live) P&L Summary" subtitle="Completed live marketplace orders only">
              <div className="space-y-2 text-xs">
                {[
                  ["Gross Merchandise Value (GMV)", fmtUsd(live.grossGmv)],
                  ["Platform Commission Revenue", fmtUsd(live.grossRevenue)],
                  ["Estimated Card Processing Fees (2.9% + $0.30)", `-${fmtUsd(live.processingExpenses)}`],
                  ["Refunded Volume", fmtUsd(live.refundsTotal)],
                  ["Lost Chargebacks", fmtUsd(data?.chargebackLosses)],
                  ["Estimated Net Platform Revenue", fmtUsd(live.netRevenue)],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between py-1.5" style={{ borderBottom: "1px solid var(--adm-border)" }}>
                    <span style={{ color: "var(--adm-text-2)" }}>{k}</span>
                    <span className="font-semibold tabular-nums">{v}</span>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Sandbox (Test) Accounting" subtitle="Isolated test-mode payments never mixed into production revenue">
              <div className="space-y-2 text-xs">
                {[
                  ["Sandbox GMV", fmtUsd(sandbox.grossGmv)],
                  ["Sandbox Commission Simulated", fmtUsd(sandbox.grossRevenue)],
                  ["Sandbox Completed Orders", sandbox.completedOrders || 0],
                  ["Sandbox Refunded Volume", fmtUsd(sandbox.refundsTotal)],
                  ["Total Refund Records", data?.refundRecordsCount || 0],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between py-1.5" style={{ borderBottom: "1px solid var(--adm-border)" }}>
                    <span style={{ color: "var(--adm-text-2)" }}>{k}</span>
                    <span className="font-semibold tabular-nums">{v}</span>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

          <SectionCard
            title="Commission Tiers & Platform Fees (%)"
            subtitle="Configure global seller-tier commission rates, category rates, buyer fees, and withdrawal fees."
          >
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 text-xs">
              {[
                ["New Seller Tier (%)", "tier_new"],
                ["Experienced Tier (%)", "tier_experienced"],
                ["Professional Tier (%)", "tier_professional"],
                ["Elite Seller Tier (%)", "tier_elite"],
                ["Accounts Category (%)", "cat_account"],
                ["Items Category (%)", "cat_items"],
                ["Top-ups Category (%)", "cat_topup"],
                ["Currency Category (%)", "cat_currency"],
                ["Boosting Category (%)", "cat_boosting"],
                ["Buyer Service Fee (%)", "buyer_service_fee_pct"],
                ["Withdrawal Fee (%)", "withdrawal_fee_pct"],
                ["Promo Commission Discount (%)", "promo_discount_pct"],
              ].map(([label, key]) => (
                <label key={key} className="space-y-1">
                  <span style={{ color: "var(--adm-text-2)" }}>{label}</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="30"
                    className="adm-input w-full"
                    value={form[key]}
                    onChange={(e) => setDraft({ ...form, [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            <div className="flex justify-end mt-4">
              <button type="button" className="adm-btn adm-btn-primary" disabled={busy} onClick={() => setConfirmSave(true)}>
                Save Fee Schedule
              </button>
            </div>
          </SectionCard>
        </>
      )}

      <ConfirmDialog
        key={confirmSave ? "open" : "closed"}
        open={confirmSave}
        title="Confirm Financial Fee Schedule Update"
        description="Commission and fee changes are logged in the financial audit ledger."
        requireReason
        minReasonLength={10}
        busy={busy}
        onCancel={() => setConfirmSave(false)}
        onConfirm={saveCommissionSettings}
      />
    </div>
  );
}
