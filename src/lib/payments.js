import { supabase } from "./supabase";

const STRIPE_CHECKOUT_ORIGIN = "https://checkout.stripe.com/";

async function getAccessToken(forceRefresh = false) {
  if (forceRefresh) {
    const { data, error } = await supabase.auth.refreshSession();
    if (error || !data?.session?.access_token) {
      throw new Error("Please sign in again to continue.");
    }
    return data.session.access_token;
  }
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.access_token) {
    const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError || !refreshed?.session?.access_token) {
      throw new Error("Please sign in again to continue.");
    }
    return refreshed.session.access_token;
  }
  return data.session.access_token;
}

async function apiRequest(path, { method = "GET", body = null, auth = true } = {}) {
  const buildHeaders = async (forceRefresh = false) => {
    const headers = {
      Accept: "application/json",
    };
    if (body !== null) {
      headers["Content-Type"] = "application/json";
    }
    if (auth) {
      const token = await getAccessToken(forceRefresh);
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  const execute = async (forceRefresh = false) => {
    const headers = await buildHeaders(forceRefresh);
    let response;
    try {
      response = await fetch(path, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        credentials: "same-origin",
      });
    } catch {
      throw new Error("Payment service is unreachable. Please check your connection.");
    }
    let data;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { response, data };
  };

  let { response, data } = await execute(false);
  if (
    auth &&
    response.status === 401 &&
    (data?.code === "SESSION_INVALID" || data?.code === "AUTH_REQUIRED")
  ) {
    try {
      ({ response, data } = await execute(true));
    } catch {
      // Keep original 401 response if refresh fails.
    }
  }

  if (!response.ok) {
    const err = new Error(
      data?.error || "Payment request failed. Please verify your orders before retrying.",
    );
    err.status = response.status;
    err.code = data?.code || "PAYMENT_ERROR";
    throw err;
  }

  return data;
}

export function isValidStripeRedirectUrl(url) {
  return typeof url === "string" && url.startsWith(STRIPE_CHECKOUT_ORIGIN);
}

export async function getPaymentConfig() {
  try {
    return await apiRequest("/api/payments/config", { method: "GET", auth: false });
  } catch {
    return {
      cardEnabled: false,
      walletEnabled: true,
      mode: "sandbox",
      threeDSPolicy: "automatic",
      depositLimits: { minUsd: 5, maxUsd: 1000 },
      publishableKeyConfigured: false,
    };
  }
}

export async function startCardCheckout({
  listingId,
  packageIndex,
  packageLabel,
  expectedPrice,
  checkoutKey,
}) {
  const data = await apiRequest("/api/payments/checkout", {
    method: "POST",
    body: {
      listingId,
      packageIndex: packageIndex ?? null,
      packageLabel: packageLabel ?? null,
      expectedPrice,
      checkoutKey,
    },
  });

  if (data?.url && !isValidStripeRedirectUrl(data.url)) {
    throw new Error("Unexpected payment redirect URL rejected for your security.");
  }

  return data;
}

export async function getCheckoutSessionStatus(sessionId) {
  return apiRequest(
    `/api/payments/checkout?session_id=${encodeURIComponent(String(sessionId || ""))}`,
    { method: "GET" },
  );
}

export async function cancelCheckoutSession(sessionId) {
  if (!sessionId) return { cancelled: false };
  try {
    return await apiRequest("/api/payments/checkout", {
      method: "POST",
      body: { action: "cancel", sessionId },
    });
  } catch {
    return { cancelled: false };
  }
}

export async function startWalletDeposit({ amountUsd, checkoutKey }) {
  const data = await apiRequest("/api/payments/deposit", {
    method: "POST",
    body: { amountUsd, checkoutKey },
  });

  if (data?.url && !isValidStripeRedirectUrl(data.url)) {
    throw new Error("Unexpected payment redirect URL rejected for your security.");
  }

  return data;
}

export async function placeSandboxWalletOrder({
  listingId,
  packageIndex,
  packageLabel,
  expectedPrice,
  checkoutKey,
}) {
  return apiRequest("/api/payments/checkout", {
    method: "POST",
    body: {
      action: "sandbox_wallet_order",
      listingId,
      packageIndex: packageIndex ?? null,
      packageLabel: packageLabel ?? null,
      expectedPrice,
      checkoutKey,
    },
  });
}

export async function requestCardRefund({ orderId, kind, reason, seenStatements }) {
  return apiRequest("/api/payments/refund", {
    method: "POST",
    body: {
      orderId,
      kind,
      reason,
      ...(seenStatements !== undefined ? { seenStatements } : {}),
    },
  });
}

function isValidStripeConnectUrl(url) {
  return (
    typeof url === "string" &&
    (url.startsWith("https://connect.stripe.com/") ||
      url.startsWith("https://dashboard.stripe.com/") ||
      url.startsWith("https://express.stripe.com/"))
  );
}

export async function getConnectStatus() {
  return apiRequest("/api/payments/connect", { method: "GET" });
}

export async function startConnectOnboarding() {
  const data = await apiRequest("/api/payments/connect", {
    method: "POST",
    body: { action: "onboard" },
  });
  if (data?.url && !isValidStripeConnectUrl(data.url)) {
    throw new Error("Unexpected Stripe onboarding URL rejected for your security.");
  }
  return data;
}

export async function openConnectDashboard() {
  const data = await apiRequest("/api/payments/connect", {
    method: "POST",
    body: { action: "dashboard" },
  });
  if (data?.url && !isValidStripeConnectUrl(data.url)) {
    throw new Error("Unexpected Stripe dashboard URL rejected for your security.");
  }
  return data;
}

export async function withdrawViaStripeConnect(amountUsd) {
  return apiRequest("/api/payments/connect", {
    method: "POST",
    body: { action: "withdraw", amountUsd },
  });
}

export async function getAdminPaymentView({ view = "overview", mode = "" } = {}) {
  const query = new URLSearchParams({ view });
  if (mode === "sandbox" || mode === "live") query.set("mode", mode);
  return apiRequest(`/api/payments/admin?${query.toString()}`, { method: "GET" });
}

export async function runAdminPaymentAction(payload) {
  return apiRequest("/api/payments/admin", {
    method: "POST",
    body: payload,
  });
}

export async function triggerOrderEmail(orderId, event) {
  if (!orderId || !event) return null;
  try {
    return await apiRequest("/api/email/order-event", {
      method: "POST",
      body: { orderId, event },
    });
  } catch {
    // Email notifications are best-effort and never block order transitions
    return null;
  }
}

const CHECKOUT_KEY_PREFIX = "arcane_checkout_key:";

export function getOrCreateCheckoutKey(scopeKey) {
  try {
    const storageKey = CHECKOUT_KEY_PREFIX + scopeKey;
    const existing = sessionStorage.getItem(storageKey);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) {
      return existing;
    }
    const created = crypto.randomUUID();
    sessionStorage.setItem(storageKey, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

export function clearCheckoutKey(scopeKey) {
  try {
    if (scopeKey) {
      sessionStorage.removeItem(CHECKOUT_KEY_PREFIX + scopeKey);
      return;
    }
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(CHECKOUT_KEY_PREFIX)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore storage access errors in restricted browsers.
  }
}
