import { existsSync } from "node:fs";
import { resolve } from "node:path";

let envLoaded = false;

export function loadLocalEnv() {
  if (envLoaded) return;
  envLoaded = true;
  if (typeof process.loadEnvFile !== "function") return;
  for (const file of [".env", ".env.local"]) {
    const full = resolve(process.cwd(), file);
    if (existsSync(full)) {
      try {
        process.loadEnvFile(full);
      } catch {
        // Ignore unreadable local env files in serverless runtimes.
      }
    }
  }
}

export class PaymentConfigError extends Error {
  constructor(message, code = "PAYMENT_NOT_CONFIGURED") {
    super(message);
    this.name = "PaymentConfigError";
    this.code = code;
    this.status = 503;
  }
}

export function deriveStripeMode(secretKey, explicitMode = "") {
  const key = String(secretKey || "").trim();
  if (!key) {
    throw new PaymentConfigError("Stripe payments are not configured on this server.");
  }

  let derived;
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) {
    derived = "sandbox";
  } else if (key.startsWith("sk_live_") || key.startsWith("rk_live_")) {
    derived = "live";
  } else {
    throw new PaymentConfigError(
      "Invalid Stripe secret key format.",
      "INVALID_STRIPE_KEY",
    );
  }

  const rawExplicit = String(explicitMode || "").trim().toLowerCase();
  if (rawExplicit) {
    const normalized =
      rawExplicit === "test"
        ? "sandbox"
        : rawExplicit === "production"
          ? "live"
          : rawExplicit;
    if (!["sandbox", "live"].includes(normalized)) {
      throw new PaymentConfigError(
        "Invalid STRIPE_MODE configuration.",
        "INVALID_STRIPE_MODE",
      );
    }
    if (normalized !== derived) {
      throw new PaymentConfigError(
        "STRIPE_MODE does not match the configured Stripe secret key environment.",
        "STRIPE_MODE_MISMATCH",
      );
    }
  }

  return derived;
}

export function getStripeRuntimeConfig(env = process.env) {
  loadLocalEnv();
  const secretKey = String(env.STRIPE_SECRET_KEY || "").trim();
  const webhookSecret = String(env.STRIPE_WEBHOOK_SECRET || "").trim();
  const explicitMode = String(env.STRIPE_MODE || "").trim();
  const publishableKey = String(
    env.VITE_STRIPE_PUBLISHABLE_KEY || env.STRIPE_PUBLISHABLE_KEY || "",
  ).trim();

  if (!secretKey) {
    return {
      configured: false,
      mode: null,
      secretKey: "",
      webhookSecret: "",
      threeDSPolicy: getThreeDSPolicy(env),
      depositLimits: getDepositLimits(env),
      publishableKeyConfigured: Boolean(publishableKey),
    };
  }

  const mode = deriveStripeMode(secretKey, explicitMode);

  if (publishableKey) {
    const pkMode = publishableKey.startsWith("pk_test_")
      ? "sandbox"
      : publishableKey.startsWith("pk_live_")
        ? "live"
        : null;
    if (pkMode && pkMode !== mode) {
      throw new PaymentConfigError(
        "Stripe publishable key environment does not match Stripe secret key.",
        "STRIPE_KEY_MISMATCH",
      );
    }
  }

  return {
    configured: true,
    mode,
    secretKey,
    webhookSecret,
    threeDSPolicy: getThreeDSPolicy(env),
    depositLimits: getDepositLimits(env),
    publishableKeyConfigured: Boolean(publishableKey),
  };
}

export function getThreeDSPolicy(env = process.env) {
  const raw = String(env.STRIPE_3DS_POLICY || "automatic").trim().toLowerCase();
  return raw === "any" ? "any" : "automatic";
}

export function getDepositLimits(env = process.env) {
  const minRaw = Number(env.MIN_DEPOSIT_USD ?? 5);
  const maxRaw = Number(env.MAX_DEPOSIT_USD ?? 1000);
  const minUsd = Number.isFinite(minRaw) && minRaw >= 1 ? Math.round(minRaw * 100) / 100 : 5;
  const maxUsd =
    Number.isFinite(maxRaw) && maxRaw >= minUsd && maxRaw <= 10000
      ? Math.round(maxRaw * 100) / 100
      : Math.max(minUsd, 1000);
  return { minUsd, maxUsd };
}

export function getAllowedOrigins(env = process.env) {
  loadLocalEnv();
  const candidates = [];
  const rawList = String(env.ALLOWED_ORIGINS || "");
  for (const part of rawList.split(",")) {
    if (part.trim()) candidates.push(part.trim());
  }
  if (env.APP_URL) candidates.push(String(env.APP_URL).trim());
  if (env.VERCEL_URL) {
    const v = String(env.VERCEL_URL).trim();
    candidates.push(v.startsWith("http") ? v : `https://${v}`);
  }
  if (env.VERCEL_PROJECT_PRODUCTION_URL) {
    const v = String(env.VERCEL_PROJECT_PRODUCTION_URL).trim();
    candidates.push(v.startsWith("http") ? v : `https://${v}`);
  }
  if (env.NODE_ENV !== "production") {
    candidates.push("http://localhost:5173", "http://127.0.0.1:5173");
  }

  const origins = new Set();
  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        origins.add(parsed.origin);
        // Allow apex <-> www sibling for production custom domains (e.g. zazastore.games <-> www.zazastore.games).
        if (
          parsed.protocol === "https:" &&
          !parsed.port &&
          parsed.hostname.includes(".") &&
          !parsed.hostname.endsWith(".vercel.app")
        ) {
          const siblingHost = parsed.hostname.startsWith("www.")
            ? parsed.hostname.slice(4)
            : `www.${parsed.hostname}`;
          origins.add(`https://${siblingHost}`);
        }
      }
    } catch {
      // Skip malformed origin entries.
    }
  }
  return origins;
}

export function resolveSafeAppUrl(req, env = process.env) {
  const allowed = getAllowedOrigins(env);
  const originHeader = String(req?.headers?.origin || "").trim();
  if (originHeader && allowed.has(originHeader)) {
    return originHeader;
  }

  const configured = String(env.APP_URL || "").trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Fall through to allowed origins.
    }
  }

  const first = allowed.values().next().value;
  if (first) return first;
  throw new PaymentConfigError("APP_URL is not configured.", "APP_URL_MISSING");
}

export function getSupabaseServerConfig(env = process.env) {
  loadLocalEnv();
  const url = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || "").trim();
  const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !serviceRoleKey) {
    throw new PaymentConfigError(
      "Server database credentials are not configured.",
      "SUPABASE_SERVER_NOT_CONFIGURED",
    );
  }
  return { url, serviceRoleKey };
}
