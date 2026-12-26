import { requireAuthenticatedActor } from "../_lib/auth.js";
import { createDepositService } from "../_lib/depositService.js";
import { applyCors, readJsonBody, sendError, sendJson } from "../_lib/security.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["POST", "OPTIONS"])) return;

  if (req.method !== "POST") {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  try {
    const actor = await requireAuthenticatedActor(req);
    const body = await readJsonBody(req);
    const service = createDepositService();
    const result = await service.createWalletDeposit({ actor, body, req });
    return sendJson(res, 200, result);
  } catch (err) {
    const status = err?.status || 500;
    if (err?.retryAfterSec) {
      res.setHeader("Retry-After", String(err.retryAfterSec));
    }
    if (status >= 500) {
      console.error("payments/deposit error:", err?.message);
    }
    return sendError(
      res,
      status,
      status >= 500 ? "Wallet deposit could not be started." : err.message,
      err?.code || "DEPOSIT_ERROR",
    );
  }
}
