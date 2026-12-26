import { applyCors, sendError, sendJson } from "../_lib/security.js";
import { createCheckoutService } from "../_lib/checkoutService.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "OPTIONS"])) return;
  if (req.method !== "GET") {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  try {
    const service = createCheckoutService();
    return sendJson(res, 200, service.getPublicPaymentConfig());
  } catch (err) {
    console.error("payments/config error:", err?.message);
    return sendError(res, 500, "Unable to read payment configuration.", "CONFIG_ERROR");
  }
}
