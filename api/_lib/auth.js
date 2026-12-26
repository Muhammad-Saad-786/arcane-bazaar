import { getSupabaseAdmin } from "./supabaseAdmin.js";

export class AuthError extends Error {
  constructor(message, status = 401, code = "UNAUTHORIZED") {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

export function decodeJwtClaims(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1], "base64url").toString("utf8");
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function extractBearerToken(req) {
  const header = String(req.headers?.authorization || "").trim();
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length >= 20 ? token : null;
}

export async function requireAuthenticatedActor(
  req,
  { supabaseAdmin = null, requireAdmin = false, env = process.env } = {},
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

  // Cryptographically verify JWT against Supabase Auth (never trust decoded claims alone).
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user || userData.user.id !== claims.sub) {
    throw new AuthError("Session expired. Sign in again.", 401, "SESSION_INVALID");
  }

  // Enforce active auth.sessions row, non-banned account, and AAL2 when MFA is enrolled.
  const { data: verification, error: rpcError } = await admin.rpc(
    "payments_verify_actor_session",
    {
      p_user: userData.user.id,
      p_session_id: String(claims.session_id),
      p_aal: String(claims.aal || "aal1"),
    },
  );

  if (rpcError || !verification || verification.valid !== true) {
    const reason = verification?.reason || "Verification required";
    const status = reason === "Account suspended" ? 403 : 401;
    const code = verification?.mfa_required
      ? "MFA_REQUIRED"
      : reason === "Account suspended"
        ? "ACCOUNT_SUSPENDED"
        : "SESSION_VERIFICATION_REQUIRED";
    throw new AuthError(reason, status, code);
  }

  if (requireAdmin) {
    if (
      verification.role !== "admin" ||
      verification.aal !== "aal2" ||
      verification.mfa_enrolled !== true
    ) {
      throw new AuthError(
        "Verified staff authenticator access is required.",
        403,
        "ADMIN_AAL2_REQUIRED",
      );
    }
  }

  return {
    userId: userData.user.id,
    email: verification.email || userData.user.email || null,
    username: verification.username || null,
    role: verification.role || "buyer",
    aal: verification.aal || "aal1",
    mfaEnrolled: Boolean(verification.mfa_enrolled),
    sessionId: String(claims.session_id),
  };
}
