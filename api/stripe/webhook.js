import { createCheckoutService } from "../_lib/checkoutService.js";
import { applySecurityHeaders, readRawBody, sendError, sendJson } from "../_lib/security.js";

// Required by Vercel Node Serverless Functions so Stripe signature verification gets raw bytes.
export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  applySecurityHeaders(res);

  if (req.method !== "POST") {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  try {
    const rawBody = await readRawBody(req, 512_000);
    const signature = req.headers?.["stripe-signature"];
    const service = createCheckoutService();
    const result = await service.handleStripeWebhook({ rawBody, signature });
    return sendJson(res, 200, result);
  } catch (err) {
    const status = err?.status || 500;
    if (status >= 500) {
      console.error("stripe/webhook error:", err?.message);
    }
    return sendError(
      res,
      status,
      status >= 500 ? "Webhook processing error." : err.message,
      err?.code || "WEBHOOK_ERROR",
    );
  }
}
