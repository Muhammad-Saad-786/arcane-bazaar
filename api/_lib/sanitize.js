// Server-side input sanitization, PostgREST filter-injection defense, UUID validation,
// and Postgres error-to-HTTP mapping.

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Strip characters that can break out of PostgREST .or()/.ilike() compound filter syntax
// or abuse SQL LIKE wildcards.
export function sanitizePostgrestTerm(value, maxLen = 80) {
  return String(value ?? "")
    .slice(0, maxLen)
    .replace(/[,()"'\\;%_*\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function assertUuid(value, label = "ID") {
  const clean = String(value ?? "").trim();
  if (!UUID_RE.test(clean)) {
    throw Object.assign(new Error(`Invalid ${label} format. Expected a valid UUID.`), {
      status: 400,
      code: "INVALID_UUID",
    });
  }
  return clean;
}

export function safeUrlOrPath(value, fallback = "") {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    return raw.slice(0, 300);
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().slice(0, 500);
    }
  } catch {
    // Reject javascript:, data:, malformed URLs
  }
  return fallback;
}

export function clampNumber(value, min, max, fallback = min) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function mapDatabaseError(err, fallback = "Database request failed.") {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  if (code === "23505" || /duplicate key/i.test(msg)) {
    return Object.assign(new Error("A record with this unique identifier or slug already exists."), {
      status: 409,
      code: "DUPLICATE_RECORD",
    });
  }
  if (code === "22P02" || /invalid input syntax for type uuid/i.test(msg)) {
    return Object.assign(new Error("Invalid identifier format provided."), {
      status: 400,
      code: "INVALID_INPUT",
    });
  }
  if (code === "23503" || /foreign key constraint/i.test(msg)) {
    return Object.assign(new Error("Referenced record does not exist."), {
      status: 400,
      code: "MISSING_REFERENCE",
    });
  }
  if (code === "23514" || /check constraint/i.test(msg)) {
    return Object.assign(new Error("Submitted value violates allowed field constraints."), {
      status: 400,
      code: "CONSTRAINT_VIOLATION",
    });
  }
  return Object.assign(new Error(msg || fallback), {
    status: err?.status || 500,
    code: err?.code || "DB_ERROR",
  });
}
