import { createHash, createHmac } from "node:crypto";
import { getAllowedOrigins } from "./env.js";

const rateBuckets = new Map();
let lastPrune = 0;

export function applySecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
}

export function applyCors(req, res, methods = ["GET", "POST", "OPTIONS"], env = process.env) {
  applySecurityHeaders(res);
  res.setHeader("Vary", "Origin");
  const origin = String(req.headers?.origin || "").trim();
  const allowed = getAllowedOrigins(env);

  if (origin) {
    if (!allowed.has(origin)) {
      if (req.method === "OPTIONS") {
        res.status(403).end();
        return false;
      }
      sendError(res, 403, "Origin not permitted.", "ORIGIN_FORBIDDEN");
      return false;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", methods.join(", "));
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization, Idempotency-Key",
    );
    res.setHeader("Access-Control-Max-Age", "600");
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return false;
  }

  return true;
}

export function sendJson(res, status, payload) {
  applySecurityHeaders(res);
  res.status(status).json(payload);
}

export function sendError(res, status, message, code = "REQUEST_FAILED", extra = {}) {
  sendJson(res, status, {
    error: message,
    code,
    ...extra,
  });
}

export function extractClientIp(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }
  const realIp = req.headers?.["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) {
    return realIp.trim().slice(0, 64);
  }
  return String(req.socket?.remoteAddress || "").slice(0, 64);
}

export function hashTelemetry(value, env = process.env) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  const salt = String(
    env.PAYMENT_TELEMETRY_SALT || env.STRIPE_WEBHOOK_SECRET || "arcane-telemetry-v1",
  );
  return createHmac("sha256", salt).update(normalized).digest("hex").slice(0, 32);
}

export function sha256Hex(bufferOrString) {
  return createHash("sha256").update(bufferOrString).digest("hex");
}

export function checkRateLimit(bucket, key, limit, windowMs, now = Date.now()) {
  if (now - lastPrune > 60_000) {
    lastPrune = now;
    for (const [k, timestamps] of rateBuckets.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < windowMs);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  const compound = `${bucket}:${key}`;
  const current = (rateBuckets.get(compound) || []).filter((ts) => now - ts < windowMs);
  if (current.length >= limit) {
    const oldest = current[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec, remaining: 0 };
  }
  current.push(now);
  rateBuckets.set(compound, current);
  return { allowed: true, retryAfterSec: 0, remaining: limit - current.length };
}

export function resetRateLimits() {
  rateBuckets.clear();
}

export async function readRawBody(req, maxBytes = 262_144) {
  if (Buffer.isBuffer(req.rawBody)) {
    if (req.rawBody.length > maxBytes) {
      const err = new Error("Payload too large");
      err.status = 413;
      throw err;
    }
    return req.rawBody;
  }

  // Read directly from the Node stream BEFORE touching req.body so standalone Vercel
  // Serverless Functions (@vercel/node) don't trigger lazy JSON parsing on req.body.
  if (req && typeof req[Symbol.asyncIterator] === "function" && !req.readableEnded) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        const err = new Error("Payload too large");
        err.status = 413;
        throw err;
      }
      chunks.push(buf);
    }
    if (chunks.length > 0) {
      return Buffer.concat(chunks);
    }
  }

  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      const err = new Error("Payload too large");
      err.status = 413;
      throw err;
    }
    return req.body;
  }
  if (typeof req.body === "string") {
    const buf = Buffer.from(req.body, "utf8");
    if (buf.length > maxBytes) {
      const err = new Error("Payload too large");
      err.status = 413;
      throw err;
    }
    return buf;
  }

  return Buffer.alloc(0);
}

export async function readJsonBody(req, maxBytes = 65_536) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const raw = await readRawBody(req, maxBytes);
  if (!raw.length) return {};
  try {
    const parsed = JSON.parse(raw.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      const err = new Error("Invalid JSON object");
      err.status = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err.status) throw err;
    const parseErr = new Error("Malformed JSON payload");
    parseErr.status = 400;
    throw parseErr;
  }
}
