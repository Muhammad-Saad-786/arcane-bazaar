import { requireAuthenticatedActor } from "../_lib/auth.js";
import { createConnectService } from "../_lib/connectService.js";
import { applyCors, readJsonBody, sendError, sendJson } from "../_lib/security.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "POST", "OPTIONS"])) return;

  if (!["GET", "POST"].includes(req.method)) {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  try {
    const actor = await requireAuthenticatedActor(req);
    const service = createConnectService();

    if (req.method === "GET") {
      const status = await service.getConnectStatus({ actor });
      return sendJson(res, 200, status);
    }

    const body = await readJsonBody(req);

    if (body?.action === "onboard") {
      const result = await service.startOnboarding({ actor, req });
      return sendJson(res, 200, result);
    }

    if (body?.action === "dashboard") {
      const result = await service.createDashboardLink({ actor });
      return sendJson(res, 200, result);
    }

    if (body?.action === "withdraw") {
      const result = await service.executeStripeWithdrawal({ actor, body });
      return sendJson(res, 200, result);
    }

    return sendError(res, 400, "Unknown Stripe Connect action.", "INVALID_ACTION");
  } catch (err) {
    const status = err?.status || 500;
    if (err?.retryAfterSec) {
      res.setHeader("Retry-After", String(err.retryAfterSec));
    }
    if (status >= 500) {
      console.error("payments/connect error:", err?.message);
    }
    return sendError(
      res,
      status,
      status >= 500 ? "Stripe Connect request failed." : err.message,
      err?.code || "CONNECT_ERROR",
    );
  }
}
