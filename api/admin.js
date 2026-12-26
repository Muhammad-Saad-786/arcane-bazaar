import {
  applyCors,
  checkRateLimit,
  extractClientIp,
  readJsonBody,
  sendError,
  sendJson,
} from "./_lib/security.js";
import { mapDatabaseError } from "./_lib/sanitize.js";
import { getSupabaseAdmin } from "./_lib/supabaseAdmin.js";
import { requireAdminStaff } from "./_lib/admin/rbac.js";
import {
  getAdminOverview,
  globalAdminSearch,
  getBuyers,
  getBuyerDetail,
  mutateBuyer,
  getSellers,
  mutateSeller,
} from "./_lib/admin/overviewAndUsers.js";
import {
  getListings,
  mutateListing,
  getGames,
  mutateGame,
  getOrders,
  getOrderDetail,
  mutateOrder,
} from "./_lib/admin/marketplaceAndOrders.js";
import {
  getPaymentsModule,
  mutatePaymentsModule,
  getWalletsModule,
  mutateWalletsModule,
  getPayoutsModule,
  mutatePayoutsModule,
  getDisputesModule,
  mutateDisputesModule,
  getRevenueModule,
  mutateRevenueModule,
} from "./_lib/admin/financeAndDisputes.js";
import {
  getTrustSafetyModule,
  mutateTrustSafetyModule,
  getSupportModule,
  mutateSupportModule,
  getReviewsModule,
  mutateReviewsModule,
  getMarketingModule,
  mutateMarketingModule,
  getContentModule,
  mutateContentModule,
  getInternationalModule,
  mutateInternationalModule,
  getNotificationsModule,
  mutateNotificationsModule,
  getStaffModule,
  mutateStaffModule,
  getSystemAuditModule,
  mutateSystemAuditModule,
} from "./_lib/admin/trustSupportGrowthSystem.js";

const FINANCIAL_POST_MODULES = new Set(["payments", "wallets", "payouts", "revenue"]);

export default async function handler(req, res) {
  if (!applyCors(req, res, ["GET", "POST", "OPTIONS"])) return;

  if (!["GET", "POST"].includes(req.method)) {
    return sendError(res, 405, "Method not allowed.", "METHOD_NOT_ALLOWED");
  }

  const clientIp = extractClientIp(req) || "unknown";
  const ipRl = checkRateLimit("admin_ip", clientIp, 180, 60_000);
  if (!ipRl.allowed) {
    res.setHeader("Retry-After", String(ipRl.retryAfterSec));
    return sendError(res, 429, "Too many admin requests. Please slow down.", "RATE_LIMITED");
  }

  try {
    const url = new URL(req.url, "http://localhost");
    const moduleName = String(
      req.query?.module || url.searchParams.get("module") || "overview",
    ).trim();

    const body = req.method === "POST" ? await readJsonBody(req, 131_072) : null;
    const effectiveModule = String(body?.module || moduleName || "overview").trim();

    const accessNeeded =
      req.method === "GET"
        ? "read"
        : FINANCIAL_POST_MODULES.has(effectiveModule) ||
            ["refund_order", "resolve_refund", "resolve_release", "decide_approval"].includes(
              body?.action,
            )
          ? "financial"
          : "write";

    const admin = getSupabaseAdmin();
    const actor = await requireAdminStaff(req, {
      module: effectiveModule,
      access: accessNeeded,
      supabaseAdmin: admin,
    });

    const userRl = checkRateLimit(
      req.method === "POST" ? "admin_post_user" : "admin_get_user",
      actor.userId,
      req.method === "POST" ? 45 : 120,
      60_000,
    );
    if (!userRl.allowed) {
      res.setHeader("Retry-After", String(userRl.retryAfterSec));
      return sendError(res, 429, "Rate limit reached. Try again in a moment.", "RATE_LIMITED");
    }

    if (req.method === "GET") {
      const sp = url.searchParams;
      switch (effectiveModule) {
        case "session":
          return sendJson(res, 200, { actor });
        case "overview":
          return sendJson(
            res,
            200,
            await getAdminOverview({
              admin,
              range: sp.get("range") || "30d",
              from: sp.get("from") || null,
              to: sp.get("to") || null,
              mode: sp.get("mode") || "all",
            }),
          );
        case "search":
          return sendJson(res, 200, await globalAdminSearch({ admin, q: sp.get("q") || "" }));
        case "buyers":
          if (sp.get("userId")) {
            return sendJson(res, 200, await getBuyerDetail({ admin, userId: sp.get("userId") }));
          }
          return sendJson(res, 200, await getBuyers({ admin }));
        case "sellers":
          return sendJson(res, 200, await getSellers({ admin }));
        case "listings":
          return sendJson(res, 200, await getListings({ admin }));
        case "games":
          return sendJson(res, 200, await getGames({ admin }));
        case "orders":
          if (sp.get("orderId")) {
            return sendJson(res, 200, await getOrderDetail({ admin, orderId: sp.get("orderId") }));
          }
          return sendJson(res, 200, await getOrders({ admin }));
        case "payments":
          return sendJson(
            res,
            200,
            await getPaymentsModule({ admin, env: process.env, mode: sp.get("mode") || null }),
          );
        case "wallets":
          return sendJson(res, 200, await getWalletsModule({ admin }));
        case "payouts":
          return sendJson(res, 200, await getPayoutsModule({ admin }));
        case "disputes":
          return sendJson(res, 200, await getDisputesModule({ admin }));
        case "trust":
          return sendJson(res, 200, await getTrustSafetyModule({ admin }));
        case "support":
          return sendJson(res, 200, await getSupportModule({ admin }));
        case "reviews":
          return sendJson(res, 200, await getReviewsModule({ admin }));
        case "revenue":
          return sendJson(res, 200, await getRevenueModule({ admin }));
        case "marketing":
          return sendJson(res, 200, await getMarketingModule({ admin }));
        case "content":
          return sendJson(res, 200, await getContentModule({ admin }));
        case "international":
          return sendJson(res, 200, await getInternationalModule({ admin }));
        case "notifications":
          return sendJson(res, 200, await getNotificationsModule({ admin }));
        case "staff":
          return sendJson(res, 200, await getStaffModule({ admin }));
        case "system":
          return sendJson(res, 200, await getSystemAuditModule({ admin, env: process.env }));
        default:
          return sendError(res, 400, "Unknown admin module.", "UNKNOWN_MODULE");
      }
    }

    // POST mutations
    switch (effectiveModule) {
      case "buyers":
        return sendJson(res, 200, await mutateBuyer({ admin, actor, body }));
      case "sellers":
        return sendJson(res, 200, await mutateSeller({ admin, actor, body }));
      case "listings":
        return sendJson(res, 200, await mutateListing({ admin, actor, body }));
      case "games":
        return sendJson(res, 200, await mutateGame({ admin, actor, body }));
      case "orders":
        return sendJson(res, 200, await mutateOrder({ admin, actor, body, env: process.env }));
      case "payments":
        return sendJson(
          res,
          200,
          await mutatePaymentsModule({ admin, actor, body, env: process.env }),
        );
      case "wallets":
        return sendJson(res, 200, await mutateWalletsModule({ admin, actor, body }));
      case "payouts":
        return sendJson(res, 200, await mutatePayoutsModule({ admin, actor, body }));
      case "disputes":
        return sendJson(
          res,
          200,
          await mutateDisputesModule({ admin, actor, body, env: process.env }),
        );
      case "trust":
        return sendJson(res, 200, await mutateTrustSafetyModule({ admin, actor, body }));
      case "support":
        return sendJson(res, 200, await mutateSupportModule({ admin, actor, body }));
      case "reviews":
        return sendJson(res, 200, await mutateReviewsModule({ admin, actor, body }));
      case "revenue":
        return sendJson(res, 200, await mutateRevenueModule({ admin, actor, body }));
      case "marketing":
        return sendJson(res, 200, await mutateMarketingModule({ admin, actor, body }));
      case "content":
        return sendJson(res, 200, await mutateContentModule({ admin, actor, body }));
      case "international":
        return sendJson(res, 200, await mutateInternationalModule({ admin, actor, body }));
      case "notifications":
        return sendJson(res, 200, await mutateNotificationsModule({ admin, actor, body }));
      case "staff":
        return sendJson(res, 200, await mutateStaffModule({ admin, actor, body }));
      case "system":
        return sendJson(
          res,
          200,
          await mutateSystemAuditModule({ admin, actor, body, env: process.env }),
        );
      default:
        return sendError(res, 400, "Unknown admin module.", "UNKNOWN_MODULE");
    }
  } catch (err) {
    const mapped = err?.status ? err : mapDatabaseError(err, "Admin operation failed.");
    const status = mapped?.status || 500;
    if (status >= 500) {
      console.error("api/admin error:", err?.stack || err?.message);
    }
    return sendError(
      res,
      status,
      status >= 500 ? "Admin operation failed. Check server logs for details." : mapped.message,
      mapped?.code || "ADMIN_ERROR",
    );
  }
}
