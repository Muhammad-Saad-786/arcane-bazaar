import { supabase } from "./supabase";
import { summarizeSales } from "./sales";

export async function sellerReport(sellerId, signal, breakdown = false) {
  const rows = [];
  const fields =
    "id,amount,currency,status,escrow_status,escrow_released_at,created_at,buyer_id";
  const joins = ",listing:listings(game:games(name),category:listing_categories(name))";
  for (;;) {
    let query = supabase
      .from("orders")
      .select(fields + (breakdown ? joins : ""))
      .eq("seller_id", sellerId)
      .eq("status", "completed")
      .eq("currency", "USD")
      .eq("escrow_status", "released")
      .order("id")
      .range(rows.length, rows.length + 499);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 500) break;
  }
  return summarizeSales(rows, Date.now());
}
