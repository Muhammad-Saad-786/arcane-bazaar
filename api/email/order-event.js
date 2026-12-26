import { requireAuthenticatedActor } from "../_lib/auth.js";
import { getSupabaseAdmin } from "../_lib/supabaseAdmin.js";
import { dispatchPaymentEmail } from "../_lib/email.js";
import { assertUuid } from "../_lib/sanitize.js";
import {
  applyCors,
  checkRateLimit,
  extractClientIp,
  readJsonBody,
  sendError,
  sendJson,
} from "../_lib/security.js";

const ALLOWED_EVENTS = new Set(["order_placed", "order_delivered", "order_completed"]);

export default async function handler(req, res) {
  if (!applyCors(req, res, ["POST", "OPTIONS"])) return;
  if (req.method !== "POST") {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  const ip = extractClientIp(req) || "unknown";
  const ipRl = checkRateLimit("email_event_ip", ip, 40, 60_000);
  if (!ipRl.allowed) {
    res.setHeader("Retry-After", String(ipRl.retryAfterSec));
    return sendError(res, 429, "Too many requests.", "RATE_LIMITED");
  }

  try {
    const actor = await requireAuthenticatedActor(req);
    const userRl = checkRateLimit("email_event_user", actor.userId, 20, 60_000);
    if (!userRl.allowed) {
      res.setHeader("Retry-After", String(userRl.retryAfterSec));
      return sendError(res, 429, "Too many email notifications triggered.", "RATE_LIMITED");
    }

    const body = await readJsonBody(req, 16_384);
    const orderId = assertUuid(body?.orderId, "orderId");
    const event = String(body?.event || "").trim();
    if (!ALLOWED_EVENTS.has(event)) {
      return sendError(res, 400, "Unsupported order email event.", "INVALID_EVENT");
    }

    const admin = getSupabaseAdmin();
    const { data: order } = await admin
      .from("orders")
      .select("id,buyer_id,seller_id,listing_id,amount,status,payment_mode")
      .eq("id", orderId)
      .maybeSingle();

    if (!order || (order.buyer_id !== actor.userId && order.seller_id !== actor.userId)) {
      return sendError(res, 404, "Order not found.", "ORDER_NOT_FOUND");
    }

    const { data: listing } = order.listing_id
      ? await admin.from("listings").select("title").eq("id", order.listing_id).maybeSingle()
      : { data: null };

    const mode = order.payment_mode === "sandbox" ? "sandbox" : "live";
    const basePayload = {
      orderId: order.id,
      amountUsd: Number(order.amount || 0),
      listingTitle: listing?.title || "Marketplace Order",
      appUrl: process.env.APP_URL || "https://zazastore.games",
    };

    const dispatches = [];
    if (event === "order_placed" && order.buyer_id === actor.userId) {
      dispatches.push(
        dispatchPaymentEmail({ admin, userId: order.buyer_id, mode, template: "order_placed", payload: basePayload }),
        dispatchPaymentEmail({ admin, userId: order.seller_id, mode, template: "seller_new_order", payload: basePayload }),
      );
    } else if (event === "order_delivered" && order.seller_id === actor.userId && order.status === "delivered") {
      dispatches.push(
        dispatchPaymentEmail({ admin, userId: order.buyer_id, mode, template: "order_delivered", payload: basePayload }),
      );
    } else if (event === "order_completed" && order.buyer_id === actor.userId && order.status === "completed") {
      dispatches.push(
        dispatchPaymentEmail({ admin, userId: order.buyer_id, mode, template: "order_completed", payload: basePayload }),
        dispatchPaymentEmail({ admin, userId: order.seller_id, mode, template: "order_completed", payload: basePayload }),
      );
    }

    const results = await Promise.all(dispatches);
    return sendJson(res, 200, { sent: results.length, statuses: results.map((r) => r.status) });
  } catch (err) {
    const status = err?.status || 500;
    if (status >= 500) console.error("email/order-event error:", err?.message);
    return sendError(
      res,
      status,
      status >= 500 ? "Email dispatch failed." : err.message,
      err?.code || "EMAIL_ERROR",
    );
  }
}
