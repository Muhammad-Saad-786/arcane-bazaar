import { supabase } from "./supabase";
import toast from "react-hot-toast";

const messages = {
  "Verification required": "Sign in again and complete authenticator verification.",
  "Withdrawal already pending": "A withdrawal is already awaiting review.",
  "Invalid withdrawal request": "Check the amount and your seller verification.",
  "Order requires review": "This order needs support review before funds can move.",
  "Order state changed":
    "The order has changed. Refresh your orders to see its current status.",
  "Offer unavailable": "This offer is no longer available.",
  "Insufficient wallet balance":
    "Your wallet balance has changed. Refresh before trying again.",
  "Package changed": "The package changed. Choose it again on the listing.",
  "Price changed": "The price changed. Review the latest offer before paying.",
  "Out of stock": "This offer is out of stock.",
  "Seller wallet unavailable": "The seller cannot receive wallet payments yet.",
  "Chargeback hold active":
    "This order is frozen due to an active payment dispute and cannot be modified.",
  "Card refund required":
    "Card orders are refunded directly back to your payment card.",
};

export async function orderRequest(name, args) {
  try {
    const { data, error } = await supabase.rpc(name, args);
    if (error || !data) throw error;
    return { success: true, id: data };
  } catch (error) {
    const message =
      messages[error?.message] ||
      (error?.code === "PGRST202"
        ? "Wallet processing is currently unavailable."
        : "We couldn't confirm the change. Check your orders before retrying.");
    toast.error(message);
    return { success: false, message };
  }
}

export function transitionOrder(id, action, values = {}) {
  return orderRequest("transition_wallet_order", {
    p_order: id,
    p_action: action,
    ...values,
  });
}
