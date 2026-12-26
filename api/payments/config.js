import {
  applyCors,
  checkRateLimit,
  extractClientIp,
  sendError,
  sendJson,
} from "../_lib/security.js";
import { createCheckoutService } from "../_lib/checkoutService.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "OPTIONS"])) return;
  if (req.method !== "GET") {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  const ip = extractClientIp(req) || "unknown";
  const rl = checkRateLimit("pay_config_ip", ip, 120, 60_000);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    return sendError(res, 429, "Too many requests. Please slow down.", "RATE_LIMITED");
  }

  try {
    const service = createCheckoutService();
    return sendJson(res, 200, service.getPublicPaymentConfig());
  } catch (err) {
    console.error("payments/config error:", err?.message);
    return sendError(res, 500, "Unable to read payment configuration.", "CONFIG_ERROR");
  }
}
