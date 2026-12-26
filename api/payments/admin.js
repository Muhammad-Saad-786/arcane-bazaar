import { requireAuthenticatedActor } from "../_lib/auth.js";
import { createAdminPaymentsService } from "../_lib/adminPaymentsService.js";
import {
  applyCors,
  checkRateLimit,
  extractClientIp,
  readJsonBody,
  sendError,
  sendJson,
} from "../_lib/security.js";

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "POST", "OPTIONS"])) return;

  if (!["GET", "POST"].includes(req.method)) {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  const ip = extractClientIp(req) || "unknown";
  const ipRl = checkRateLimit("pay_admin_ip", ip, 120, 60_000);
  if (!ipRl.allowed) {
    res.setHeader("Retry-After", String(ipRl.retryAfterSec));
    return sendError(res, 429, "Too many requests.", "RATE_LIMITED");
  }

  try {
    // Strictly requires unbanned admin with enrolled TOTP MFA and verified AAL2 session!
    const actor = await requireAuthenticatedActor(req, { requireAdmin: true });
    const userRl = checkRateLimit(
      "pay_admin_user",
      actor.userId,
      req.method === "POST" ? 30 : 90,
      60_000,
    );
    if (!userRl.allowed) {
      res.setHeader("Retry-After", String(userRl.retryAfterSec));
      return sendError(res, 429, "Rate limit exceeded. Try again shortly.", "RATE_LIMITED");
    }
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
