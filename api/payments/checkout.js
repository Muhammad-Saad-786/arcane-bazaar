import { requireAuthenticatedActor } from "../_lib/auth.js";
import { createCheckoutService } from "../_lib/checkoutService.js";
import { applyCors, readJsonBody, sendError, sendJson } from "../_lib/security.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "POST", "OPTIONS"])) return;

  if (!["GET", "POST"].includes(req.method)) {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  try {
    const actor = await requireAuthenticatedActor(req);
    const service = createCheckoutService();

    if (req.method === "GET") {
      const sessionId =
        req.query?.session_id ||
        new URL(req.url, "http://localhost").searchParams.get("session_id");
      const status = await service.getCheckoutStatus({ actor, sessionId });
      return sendJson(res, 200, status);
    }

    const body = await readJsonBody(req);

    // Explicit cancel acknowledgement from /payment/cancel page.
    if (body?.action === "cancel" && body?.sessionId) {
      const cancelled = await service.markCancelledSession({
        actor,
        sessionId: body.sessionId,
      });
      return sendJson(res, 200, cancelled);
    }

    // Server-gated sandbox wallet checkout (disabled in live mode).
    if (body?.action === "sandbox_wallet_order") {
      const walletRes = await service.placeSandboxWalletOrder({ actor, body, req });
      return sendJson(res, 200, walletRes);
    }

    const result = await service.createCardCheckout({ actor, body, req });
    return sendJson(res, 200, result);
  } catch (err) {
    const status = err?.status || 500;
    if (err?.retryAfterSec) {
      res.setHeader("Retry-After", String(err.retryAfterSec));
    }
    if (status >= 500) {
      console.error("payments/checkout error:", err?.message);
    }
    return sendError(
      res,
      status,
      status >= 500 ? "Payment request could not be processed." : err.message,
      err?.code || "CHECKOUT_ERROR",
    );
  }
}
