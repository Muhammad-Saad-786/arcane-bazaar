import { hasStoredRefreshSession } from "./assurance.js";

export const authStorageKey = "zaza-auth-token";

export function hasSavedLogin(browser) {
  try {
    return hasStoredRefreshSession(browser.localStorage, authStorageKey);
  } catch {
    return false;
  }
}

// Supabase owns token rotation. A temporary null INITIAL_SESSION can occur
// while the refresh endpoint is offline or another tab rotates its token.
export function observeLogin(auth, browser, apply, pending) {
  let active = true;
  let revision = 0;
  let timer;
  let attempts = 0;
  let recovering = false;
  let signedIn = false;

  function commit(event, session) {
    revision++;
    clearTimeout(timer);
    recovering = false;
    attempts = 0;
    signedIn = Boolean(session?.user);
    apply(event, session);
  }

  function schedule() {
    recovering = true;
    pending(attempts > 0);
    clearTimeout(timer);
    // The SDK can cache a failed refresh for up to a minute.
    const delay = [350, 2000, 10000, 30000][Math.min(attempts++, 3)];
    timer = setTimeout(restore, delay);
  }

  async function restore() {
    if (!active) return;
    clearTimeout(timer);
    const request = ++revision;
    let result;
    try {
      result = await auth.getSession();
    } catch {
      // Network failures should never erase a persisted login.
    }
    if (!active || request !== revision) return;
    const session = result?.data?.session;
    if (session?.user) return commit("INITIAL_SESSION", session);
    if (
      !hasSavedLogin(browser) ||
      [401, 403].includes(result?.error?.status) ||
      [
        "session_not_found",
        "refresh_token_not_found",
        "refresh_token_already_used",
        "invalid_grant",
      ].includes(result?.error?.code)
    ) {
      commit("SIGNED_OUT", null);
    } else {
      schedule();
    }
  }

  function sync(event) {
    if (event.key !== authStorageKey && event.key !== null) return;
    if (!hasSavedLogin(browser)) commit("SIGNED_OUT", null);
    else void restore();
  }

  function reconnect() {
    if (recovering) void restore();
  }

  const {
    data: { subscription },
  } = auth.onAuthStateChange((event, session) => {
    if (!active) return;
    if (event === "INITIAL_SESSION" && !session?.user && signedIn) return;
    if (event === "INITIAL_SESSION" && !session?.user && hasSavedLogin(browser)) {
      schedule();
    } else {
      commit(event, session);
    }
  });
  browser.addEventListener("storage", sync);
  browser.addEventListener("online", reconnect);
  return () => {
    active = false;
    clearTimeout(timer);
    browser.removeEventListener("storage", sync);
    browser.removeEventListener("online", reconnect);
    subscription.unsubscribe();
  };
}
