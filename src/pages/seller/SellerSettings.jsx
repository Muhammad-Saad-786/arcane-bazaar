import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  HiOutlineCreditCard,
  HiOutlineClock,
  HiOutlineBell,
  HiOutlinePause,
} from "react-icons/hi";
import toast from "react-hot-toast";
import { useT } from "../../stores/useLanguageStore";
import useAuthStore from "../../stores/useAuthStore";
import useSellerStore from "../../stores/useSellerStore";
import GlassCard from "../../components/ui/GlassCard";
import Button from "../../components/ui/Button";

const SELLER_NOTIF_ITEMS = [
  { key: "new_order", label: "New paid order received" },
  { key: "payment", label: "Payment & escrow released" },
  { key: "dispute", label: "Order disputed" },
  { key: "review", label: "New buyer review received" },
  { key: "withdrawal", label: "Withdrawal / payout processed" },
];

export default function SellerSettings() {
  const t = useT();
  const navigate = useNavigate();
  const { profile, updateProfile } = useAuthStore();
  const { toggleVacationMode } = useSellerStore();

  const [deliveryTime, setDeliveryTime] = useState(profile?.delivery_time || "30");
  const [vacationMode, setVacationMode] = useState(Boolean(profile?.vacation_mode));
  const [payouts, setPayouts] = useState({
    paypal_email: profile?.paypal_email || "",
    bank_name: profile?.bank_name || "",
    bank_account: profile?.bank_account || "",
    binance_usdt: profile?.binance_usdt || "",
  });

  const defaultNotifs = SELLER_NOTIF_ITEMS.reduce((acc, item) => ({ ...acc, [item.key]: true }), {});
  const [notifPrefs, setNotifPrefs] = useState({
    ...defaultNotifs,
    ...(profile?.notification_preferences || {}),
  });
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const mins = Math.max(1, Math.min(10080, Number(deliveryTime) || 30));
    setSaving(true);
    const result = await updateProfile({
      delivery_time: String(mins),
      vacation_mode: vacationMode,
      paypal_email: payouts.paypal_email.trim() || null,
      bank_name: payouts.bank_name.trim() || null,
      bank_account: payouts.bank_account.trim() || null,
      binance_usdt: payouts.binance_usdt.trim() || null,
      notification_preferences: {
        ...(profile?.notification_preferences || {}),
        ...notifPrefs,
      },
    });
    setSaving(false);
    if (result.success) toast.success("Seller settings saved!");
    else toast.error(result.error || "Failed to save settings");
  };

  const handleVacationToggle = async () => {
    const newState = !vacationMode;
    setVacationMode(newState);
    await toggleVacationMode(newState);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-6 max-w-full mx-auto"
    >
      <h1 className="text-2xl font-display font-extrabold text-white">{t("Settings")}</h1>

      <GlassCard className="p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <HiOutlineCreditCard className="w-5 h-5 text-arcane-gold" /> Payout Methods
            </h2>
            <p className="text-text-muted text-sm mt-0.5">
              Connect Stripe Express for automated payouts, or save fallback payout details below.
            </p>
          </div>
          <Button
            variant="gold"
            size="sm"
            onClick={() => navigate("/seller-dashboard/revenue")}
          >
            Manage Stripe Connect Payouts
          </Button>
        </div>

        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <label className="space-y-1">
            <span className="text-xs text-text-secondary">PayPal Email (optional)</span>
            <input
              type="email"
              value={payouts.paypal_email}
              onChange={(e) => setPayouts((p) => ({ ...p, paypal_email: e.target.value }))}
              placeholder="seller@example.com"
              className="w-full bg-[#1E1D24] border border-[#2A2932] rounded-xl py-2.5 px-3.5 text-white outline-none focus:border-arcane-gold/50"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-text-secondary">USDT (TRC20/BEP20) Address (optional)</span>
            <input
              type="text"
              value={payouts.binance_usdt}
              onChange={(e) => setPayouts((p) => ({ ...p, binance_usdt: e.target.value }))}
              placeholder="Wallet address"
              className="w-full bg-[#1E1D24] border border-[#2A2932] rounded-xl py-2.5 px-3.5 text-white outline-none focus:border-arcane-gold/50"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-text-secondary">Bank Name (optional)</span>
            <input
              type="text"
              value={payouts.bank_name}
              onChange={(e) => setPayouts((p) => ({ ...p, bank_name: e.target.value }))}
              placeholder="e.g. Chase, Wise, HBL"
              className="w-full bg-[#1E1D24] border border-[#2A2932] rounded-xl py-2.5 px-3.5 text-white outline-none focus:border-arcane-gold/50"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-text-secondary">IBAN / Account Number (optional)</span>
            <input
              type="text"
              value={payouts.bank_account}
              onChange={(e) => setPayouts((p) => ({ ...p, bank_account: e.target.value }))}
              placeholder="Account / IBAN"
              className="w-full bg-[#1E1D24] border border-[#2A2932] rounded-xl py-2.5 px-3.5 text-white outline-none focus:border-arcane-gold/50"
            />
          </label>
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <h2 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
          <HiOutlineClock className="w-5 h-5 text-arcane-gold" /> Delivery Settings
        </h2>
        <div>
          <label className="text-sm text-text-secondary mb-2 block">
            Default Delivery Time (minutes)
          </label>
          <input
            type="number"
            min={1}
            max={10080}
            value={deliveryTime}
            onChange={(e) => setDeliveryTime(e.target.value)}
            className="bg-[#1E1D24] border border-[#2A2932] rounded-xl py-3 px-4 text-white text-sm outline-none w-36"
          />
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <h2 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
          <HiOutlinePause className="w-5 h-5 text-arcane-gold" /> Vacation Mode
        </h2>
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-white text-sm">Pause all listings</p>
            <p className="text-text-muted text-xs mt-1">
              Buyers won't be able to purchase while vacation mode is on
            </p>
          </div>
          <button
            type="button"
            aria-pressed={vacationMode}
            onClick={handleVacationToggle}
            className={`relative w-12 h-7 rounded-full transition-all shrink-0 ${vacationMode ? "bg-arcane-gold" : "bg-[#2A2932]"}`}
          >
            <div
              className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${vacationMode ? "left-6" : "left-1"}`}
            />
          </button>
        </div>
      </GlassCard>

      <GlassCard className="p-6">
        <h2 className="text-lg font-semibold text-white mb-4 flex items-center gap-2">
          <HiOutlineBell className="w-5 h-5 text-arcane-gold" /> Notification Preferences
        </h2>
        <div className="divide-y divide-arcane-border">
          {SELLER_NOTIF_ITEMS.map((item) => {
            const on = Boolean(notifPrefs[item.key]);
            return (
              <div key={item.key} className="flex items-center justify-between py-3">
                <span className="text-white text-sm">{item.label}</span>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setNotifPrefs((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                  className={`relative w-12 h-7 rounded-full transition-all shrink-0 ${on ? "bg-arcane-gold" : "bg-[#2A2932]"}`}
                >
                  <div
                    className={`absolute top-1 w-5 h-5 rounded-full bg-white transition-all ${on ? "left-6" : "left-1"}`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </GlassCard>

      <Button onClick={handleSave} variant="gold" size="lg" className="w-full justify-center" disabled={saving}>
        {saving ? "Saving..." : "Save Settings"}
      </Button>
    </motion.div>
  );
}
