import { decodeJwtClaims, extractBearerToken, AuthError } from "../auth.js";
import { getSupabaseAdmin } from "../supabaseAdmin.js";
import { extractClientIp, hashTelemetry } from "../security.js";

export const STAFF_ROLES = {
  super_admin: {
    label: "Super Admin",
    description: "Complete platform, financial, security, and staff control",
    permissions: { "*": ["read", "write", "financial"] },
  },
  operations_manager: {
    label: "Operations Manager",
    description: "Marketplace, order, listing, game, buyer, seller, and support operations",
    permissions: {
      overview: ["read"],
      search: ["read"],
      buyers: ["read", "write"],
      sellers: ["read", "write"],
      listings: ["read", "write"],
      games: ["read", "write"],
      orders: ["read", "write"],
      reviews: ["read", "write"],
      support: ["read", "write"],
      notifications: ["read", "write"],
      disputes: ["read"],
      wallets: ["read"],
      payouts: ["read"],
      system: ["read"],
    },
  },
  finance_manager: {
    label: "Finance Manager",
    description: "Payments, Stripe reconciliation, wallets, escrow, refunds, payouts, and revenue",
    permissions: {
      overview: ["read"],
      search: ["read"],
      payments: ["read", "write", "financial"],
      wallets: ["read", "write", "financial"],
      payouts: ["read", "write", "financial"],
      revenue: ["read", "write", "financial"],
      orders: ["read", "financial"],
      buyers: ["read"],
      sellers: ["read", "write"],
      staff: ["read", "financial"],
      system: ["read"],
    },
  },
  trust_safety_officer: {
    label: "Trust & Safety Officer",
    description: "Fraud detection, reports, risk rules, blacklists, and account restrictions",
    permissions: {
      overview: ["read"],
      search: ["read"],
      trust: ["read", "write"],
      buyers: ["read", "write"],
      sellers: ["read", "write"],
      listings: ["read", "write"],
      reviews: ["read", "write"],
      orders: ["read"],
      wallets: ["read", "financial"],
      payments: ["read"],
      system: ["read"],
    },
  },
  dispute_manager: {
    label: "Dispute Manager",
    description: "Dispute investigation, evidence review, escrow releases, and dispute refunds",
    permissions: {
      overview: ["read"],
      search: ["read"],
      disputes: ["read", "write", "financial"],
      orders: ["read", "write"],
      buyers: ["read"],
      sellers: ["read"],
      payments: ["read", "financial"],
      trust: ["read"],
    },
  },
  support_agent: {
    label: "Support Agent",
    description: "Customer support tickets, buyer/seller assistance, and individual notices",
    permissions: {
      overview: ["read"],
      search: ["read"],
      support: ["read", "write"],
      buyers: ["read", "write"],
      sellers: ["read"],
      orders: ["read"],
      reviews: ["read"],
      notifications: ["read", "write"],
    },
  },
  kyc_reviewer: {
    label: "KYC Reviewer",
    description: "Seller identity verification, onboarding approvals, and seller eligibility",
    permissions: {
      overview: ["read"],
      search: ["read"],
      sellers: ["read", "write"],
      buyers: ["read"],
      trust: ["read"],
    },
  },
  content_manager: {
    label: "Content Manager",
    description: "Games, categories, Help Center articles, FAQs, policies, and international settings",
    permissions: {
      overview: ["read"],
      search: ["read"],
      games: ["read", "write"],
      content: ["read", "write"],
      international: ["read", "write"],
      listings: ["read"],
    },
  },
  marketing_manager: {
    label: "Marketing Manager",
    description: "Coupons, promotional campaigns, loyalty, announcements, and featured placements",
    permissions: {
      overview: ["read"],
      search: ["read"],
      marketing: ["read", "write"],
      notifications: ["read", "write"],
      content: ["read", "write"],
      revenue: ["read"],
    },
  },
  analyst: {
    label: "Analyst",
    description: "Read-only analytics, reporting, and exports across marketplace modules",
    permissions: {
      overview: ["read"],
      search: ["read"],
      buyers: ["read"],
      sellers: ["read"],
      listings: ["read"],
      games: ["read"],
      orders: ["read"],
      payments: ["read"],
      wallets: ["read"],
      payouts: ["read"],
      disputes: ["read"],
      trust: ["read"],
      support: ["read"],
      reviews: ["read"],
      revenue: ["read"],
      marketing: ["read"],
      content: ["read"],
      international: ["read"],
      notifications: ["read"],
      system: ["read"],
    },
  },
};

export function hasStaffPermission(staffRole, module, access = "read", overrides = {}) {
  const overridePerms = overrides?.[module];
  if (Array.isArray(overridePerms)) {
    return overridePerms.includes(access);
  }
  const roleDef = STAFF_ROLES[staffRole];
  if (!roleDef) return false;
  const wildcard = roleDef.permissions["*"];
  if (Array.isArray(wildcard) && wildcard.includes(access)) return true;
  const modPerms = roleDef.permissions[module];
  return Array.isArray(modPerms) && modPerms.includes(access);
}

export function listAllowedModules(staffRole, overrides = {}) {
  const allModules = [
    "overview",
    "search",
    "buyers",
    "sellers",
    "listings",
    "games",
    "orders",
    "payments",
    "wallets",
    "payouts",
    "disputes",
    "trust",
    "support",
    "reviews",
    "revenue",
    "marketing",
    "content",
    "international",
    "notifications",
    "staff",
    "system",
  ];
  const result = {};
  for (const mod of allModules) {
    result[mod] = {
      read: hasStaffPermission(staffRole, mod, "read", overrides),
      write: hasStaffPermission(staffRole, mod, "write", overrides),
      financial: hasStaffPermission(staffRole, mod, "financial", overrides),
    };
  }
  return result;
}

export async function requireAdminStaff(
  req,
  { module = "overview", access = "read", supabaseAdmin = null, env = process.env } = {},
) {
  const token = extractBearerToken(req);
  if (!token) {
    throw new AuthError("Authentication required.", 401, "AUTH_REQUIRED");
  }

  const claims = decodeJwtClaims(token);
  if (!claims?.sub || !claims?.session_id) {
    throw new AuthError("Invalid authentication session.", 401, "INVALID_TOKEN");
  }

  const admin = supabaseAdmin || getSupabaseAdmin(env);
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData?.user || userData.user.id !== claims.sub) {
    throw new AuthError("Session expired. Sign in again.", 401, "SESSION_INVALID");
  }

  const { data: staff, error: rpcErr } = await admin.rpc("admin_resolve_staff_access", {
    p_user: userData.user.id,
    p_session_id: String(claims.session_id),
    p_aal: String(claims.aal || "aal1"),
  });

  if (rpcErr || !staff || staff.valid !== true) {
    const code = staff?.mfa_required ? "ADMIN_AAL2_REQUIRED" : "ADMIN_FORBIDDEN";
    throw new AuthError(
      staff?.reason || "Verified staff access is required.",
      403,
      code,
    );
  }

  if (module !== "session") {
    const permitted = hasStaffPermission(
      staff.staff_role,
      module,
      access,
      staff.permissions_override || {},
    );
    if (!permitted) {
      throw new AuthError(
        `Your role (${STAFF_ROLES[staff.staff_role]?.label || staff.staff_role}) does not have ${access} permission for ${module}.`,
        403,
        "RBAC_DENIED",
      );
    }
  }

  return {
    userId: userData.user.id,
    username: staff.username || null,
    email: staff.email || userData.user.email || null,
    role: staff.profile_role || "admin",
    staffRole: staff.staff_role,
    staffRoleLabel: STAFF_ROLES[staff.staff_role]?.label || staff.staff_role,
    permissions: listAllowedModules(staff.staff_role, staff.permissions_override || {}),
    aal: staff.aal || "aal2",
    mfaEnrolled: true,
    ipHash: hashTelemetry(extractClientIp(req), env),
  };
}

export async function writeAuditLog(
  admin,
  actor,
  {
    module,
    action,
    targetType,
    targetId = null,
    isFinancial = false,
    before = null,
    after = null,
    reason = null,
  },
) {
  try {
    const { error } = await admin.rpc("admin_write_audit_log", {
      p_actor_id: actor.userId,
      p_actor_role: actor.staffRole,
      p_module: module,
      p_action: action,
      p_target_type: targetType,
      p_target_id: targetId ? String(targetId) : null,
      p_is_financial: Boolean(isFinancial),
      p_before: before,
      p_after: after,
      p_reason: reason,
      p_ip_hash: actor.ipHash || null,
    });
    if (error) console.error("admin_write_audit_log error:", error.message);
  } catch (err) {
    console.error("admin_write_audit_log failed:", err?.message);
  }
}
