import { requireAuthenticatedActor } from "../_lib/auth.js";
import { createAdminPaymentsService } from "../_lib/adminPaymentsService.js";
import { applyCors, readJsonBody, sendError, sendJson } from "../_lib/security.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "POST", "OPTIONS"])) return;

  if (!["GET", "POST"].includes(req.method)) {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  try {
    // Strictly requires unbanned admin with enrolled TOTP MFA and verified AAL2 session!
    const actor = await requireAuthenticatedActor(req, { requireAdmin: true });
    const service = createAdminPaymentsService();

    if (req.method === "GET") {
      const url = new URL(req.url, "http://localhost");
      const view = req.query?.view || url.searchParams.get("view") || "overview";
      const mode = req.query?.mode || url.searchParams.get("mode") || null;
      const limit = req.query?.limit || url.searchParams.get("limit") || 30;
      const data = await service.getDashboardData({ view, mode, limit });
      return sendJson(res, 200, data);
    }

    const body = await readJsonBody(req);
    const result = await service.handleAdminAction({ actor, body });
    return sendJson(res, 200, result);
  } catch (err) {
    const status = err?.status || 500;
    if (status >= 500) {
      console.error("payments/admin error:", err?.message);
    }
    return sendError(
      res,
      status,
      status >= 500 ? "Admin payment operation failed." : err.message,
      err?.code || "ADMIN_PAYMENT_ERROR",
    );
  }
}
