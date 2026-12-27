import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

async function getToken(forceRefresh = false) {
  if (forceRefresh) {
    const { data, error } = await supabase.auth.refreshSession();
    if (error || !data?.session?.access_token) {
      throw new Error("Sign in again to access the admin console.");
    }
    return data.session.access_token;
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.access_token) {
    const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError || !refreshed?.session?.access_token) {
      throw new Error("Sign in again to access the admin console.");
    }
    return refreshed.session.access_token;
  }
  return data.session.access_token;
}

async function fetchWithRefreshRetry(url, init) {
  const token = await getToken(false);
  const run = (bearer) =>
    fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${bearer}`,
      },
      credentials: "same-origin",
    });

  let res = await run(token);
  let data = await res.json().catch(() => null);
  if (
    res.status === 401 &&
    (data?.code === "SESSION_INVALID" || data?.code === "AUTH_REQUIRED")
  ) {
    try {
      const freshToken = await getToken(true);
      res = await run(freshToken);
      data = await res.json().catch(() => null);
    } catch {
      // Surface original 401 response if refresh fails.
    }
  }
  return { res, data };
}

export async function adminGet(module, params = {}) {
  const qs = new URLSearchParams({ module });
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  }
  const { res, data } = await fetchWithRefreshRetry(`/api/admin?${qs.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    const err = new Error(data?.error || "Admin request failed.");
    err.status = res.status;
    err.code = data?.code || "ADMIN_ERROR";
    throw err;
  }
  return data;
}

const moduleCache = new Map();
const CACHE_TTL_MS = 15_000;

export function invalidateAdminCache(modulePrefix = null) {
  if (!modulePrefix) {
    moduleCache.clear();
    return;
  }
  for (const k of moduleCache.keys()) {
    if (k.startsWith(`["${modulePrefix}"`)) moduleCache.delete(k);
  }
}

export async function adminPost(module, payload = {}) {
  const { res, data } = await fetchWithRefreshRetry("/api/admin", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ module, ...payload }),
  });
  if (!res.ok) {
    const err = new Error(
      data?.error ||
        (res.status === 429
          ? "Too many requests. Please wait a few seconds."
          : res.status === 404
            ? "Admin API route unavailable. Restart the backend server."
            : "Admin action failed."),
    );
    err.status = res.status;
    err.code = data?.code || "ADMIN_ERROR";
    throw err;
  }
  invalidateAdminCache();
  return data;
}

function readFreshCache(cacheKey) {
  const entry = moduleCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.ts >= CACHE_TTL_MS) {
    moduleCache.delete(cacheKey);
    return null;
  }
  return entry.data;
}

export function useAdminData(module, params = {}, externalToken = 0) {
  const cacheKey = JSON.stringify([module, params]);
  const key = JSON.stringify([module, params, externalToken]);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState(() => {
    const cached = readFreshCache(cacheKey);
    return {
      key: cached ? `${key}:0` : "",
      loading: !cached,
      data: cached,
      error: "",
    };
  });

  const reload = useCallback(() => {
    invalidateAdminCache();
    setRevision((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const [mod, p] = JSON.parse(key);
    adminGet(mod, p)
      .then((data) => {
        moduleCache.set(cacheKey, { data, ts: Date.now() });
        if (active) setState({ key: `${key}:${revision}`, loading: false, data, error: "" });
      })
      .catch((err) => {
        if (active) {
          setState((prev) => ({
            key: `${key}:${revision}`,
            loading: false,
            data: prev.data,
            error: err?.message || "Unable to load data.",
          }));
        }
      });
    return () => {
      active = false;
    };
  }, [key, cacheKey, revision]);

  const currentKey = `${key}:${revision}`;
  const isCurrent = state.key === currentKey;

  return {
    loading: !isCurrent && !state.data ? true : state.loading,
    data: state.data,
    error: isCurrent ? state.error : "",
    reload,
  };
}

export function exportToCsv(filename, rows, columns) {
  if (!Array.isArray(rows) || rows.length === 0) return;
  const cols =
    columns && columns.length
      ? columns
      : Object.keys(rows[0]).map((key) => ({ key, label: key }));

  const escapeCell = (val) => {
    const raw = val === null || val === undefined ? "" : typeof val === "object" ? JSON.stringify(val) : String(val);
    const neutralized = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return `"${neutralized.replaceAll('"', '""')}"`;
  };

  const lines = [
    cols.map((c) => escapeCell(c.label || c.key)).join(","),
    ...rows.map((r) =>
      cols
        .map((c) => {
          const val = typeof c.exportValue === "function" ? c.exportValue(r) : r[c.key];
          return escapeCell(val);
        })
        .join(","),
    ),
  ];

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function fmtUsd(v) {
  return `$${Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtDate(v) {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
