import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Globe, Coins, ShieldBan, Clock } from "lucide-react";
import { adminPost, useAdminData } from "../../lib/adminApi";
import {
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
} from "../../components/admin/AdminUI";

export default function AdminInternational() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("international", {}, reloadToken);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const srv = data?.international || {};
  const form = draft ?? {
    languages: (srv.languages || ["en"]).join(", "),
    currenciesJson: JSON.stringify(srv.currencies || { USD: 1 }, null, 2),
    restricted_countries: (srv.restricted_countries || []).join(", "),
    tax_enabled: Boolean(srv.tax_enabled),
    default_tax_pct: srv.default_tax_pct ?? 0,
    timezone: srv.timezone || "UTC",
  };

  async function save(e) {
    e.preventDefault();
    let parsedCurrencies;
    try {
      parsedCurrencies = JSON.parse(form.currenciesJson);
      if (!parsedCurrencies || typeof parsedCurrencies !== "object" || Array.isArray(parsedCurrencies)) {
        throw new Error("Currencies must be a JSON object");
      }
    } catch {
      toast.error("Exchange rates must be valid JSON (e.g. {\"USD\": 1, \"EUR\": 0.92}).");
      return;
    }

    setBusy(true);
    try {
      await adminPost("international", {
        action: "update_international",
        settings: {
          languages: form.languages.split(",").map((s) => s.trim()).filter(Boolean),
          currencies: parsedCurrencies,
          restricted_countries: form.restricted_countries.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
          tax_enabled: Boolean(form.tax_enabled),
          default_tax_pct: Number(form.default_tax_pct || 0),
          timezone: form.timezone.trim() || "UTC",
        },
      });
      toast.success("International marketplace settings saved.");
      setDraft(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="International Marketplace Settings"
        subtitle="Supported languages, multi-currency exchange rates, country restrictions, tax collection, and timezone standards."
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard label="Languages" value={(srv.languages || []).length} icon={Globe} tone="info" />
            <StatCard label="Currencies" value={Object.keys(srv.currencies || {}).length} icon={Coins} tone="success" />
            <StatCard label="Restricted Countries" value={(srv.restricted_countries || []).length} icon={ShieldBan} tone="warning" />
            <StatCard label="Default Timezone" value={srv.timezone || "UTC"} sub={srv.tax_enabled ? `Tax ${srv.default_tax_pct || 0}%` : "Tax disabled"} icon={Clock} />
          </div>

          <SectionCard title="Localization, FX Rates & Regional Compliance" subtitle="Changes apply globally and are recorded in the admin audit log">
            <form onSubmit={save} className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl text-xs">
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Supported Language Codes (comma-separated)</span>
                <input
                  className="adm-input w-full font-mono"
                  value={form.languages}
                  onChange={(e) => setDraft({ ...form, languages: e.target.value })}
                />
              </label>

              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Default Reporting Timezone</span>
                <input
                  className="adm-input w-full"
                  placeholder="UTC, America/New_York, Asia/Karachi..."
                  value={form.timezone}
                  onChange={(e) => setDraft({ ...form, timezone: e.target.value })}
                />
              </label>

              <label className="space-y-1 md:col-span-2">
                <span style={{ color: "var(--adm-text-2)" }}>Restricted Country ISO Codes (comma-separated, e.g. KP, SY)</span>
                <input
                  className="adm-input w-full font-mono uppercase"
                  placeholder="Leave blank for global availability"
                  value={form.restricted_countries}
                  onChange={(e) => setDraft({ ...form, restricted_countries: e.target.value })}
                />
              </label>

              <label className="space-y-1 md:col-span-2">
                <span style={{ color: "var(--adm-text-2)" }}>Supported Currencies & Exchange Rates vs USD (JSON)</span>
                <textarea
                  rows={8}
                  className="adm-textarea w-full font-mono"
                  value={form.currenciesJson}
                  onChange={(e) => setDraft({ ...form, currenciesJson: e.target.value })}
                />
              </label>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.tax_enabled}
                    onChange={(e) => setDraft({ ...form, tax_enabled: e.target.checked })}
                  />
                  <span>Enable Regional VAT / Sales Tax</span>
                </label>
              </div>

              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Default Tax Rate (%)</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="35"
                  className="adm-input w-full"
                  value={form.default_tax_pct}
                  onChange={(e) => setDraft({ ...form, default_tax_pct: e.target.value })}
                />
              </label>

              <div className="md:col-span-2 flex justify-end">
                <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                  {busy ? "Saving..." : "Save International Settings"}
                </button>
              </div>
            </form>
          </SectionCard>
        </>
      )}
    </div>
  );
}
