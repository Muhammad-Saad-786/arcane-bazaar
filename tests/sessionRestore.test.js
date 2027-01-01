import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { authStorageKey, observeLogin } from "../src/lib/sessionRestore.js";
import { resolveAuthTransition, readAssurance } from "../src/lib/assurance.js";

const user = {
  id: "returning",
  factors: [{ id: "totp", factor_type: "totp", status: "verified" }],
};
function session(aal, seconds = 3600) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const payload = Buffer.from(JSON.stringify({ aal, exp, sub: user.id })).toString(
    "base64url",
  );
  return {
    access_token: "e30." + payload + ".test",
    expires_at: exp,
    expires_in: seconds,
    token_type: "bearer",
    user,
    refresh_token: "test-refresh",
  };
}

function fixture(t, getSession) {
  const events = [],
    listeners = {};
  let saved = JSON.stringify(session("aal2", -5));
  let emit;
  const browser = {
    localStorage: { getItem: () => saved },
    addEventListener: (name, fn) => {
      listeners[name] = fn;
    },
    removeEventListener: (name) => {
      delete listeners[name];
    },
  };
  const cleanup = observeLogin(
    {
      getSession,
      onAuthStateChange(fn) {
        emit = fn;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    browser,
    (event, session) => events.push([event, session]),
    () => {},
  );
  t.after(cleanup);
  emit("INITIAL_SESSION", null);
  return {
    events,
    emit,
    reconnect: listeners.online,
    logout() {
      saved = null;
      listeners.storage({ key: authStorageKey });
    },
  };
}

test("an offline opening waits for the saved session and recovers on reconnect", async (t) => {
  let calls = 0;
  const restored = session("aal2");
  const f = fixture(t, async () => {
    if (!calls++) throw new Error("offline");
    return { data: { session: restored } };
  });
  f.reconnect();
  await Promise.resolve();
  assert.deepEqual(f.events, []);
  f.reconnect();
  await Promise.resolve();
  assert.deepEqual(f.events, [["INITIAL_SESSION", restored]]);
});

test("another tab signing out wins over a pending refresh", async (t) => {
  const f = fixture(t, async () => ({ data: { session: session("aal2") } }));
  f.reconnect();
  f.logout();
  await Promise.resolve();
  assert.deepEqual(f.events, [["SIGNED_OUT", null]]);
});

test("revoked refresh credentials stop recovery", async (t) => {
  const f = fixture(t, async () => ({ error: { code: "refresh_token_not_found" } }));
  f.reconnect();
  await Promise.resolve();
  assert.deepEqual(f.events, [["SIGNED_OUT", null]]);
});

test("a lower assurance token cannot inherit MFA from a previous session", () => {
  const next = resolveAuthTransition({
    event: "TOKEN_REFRESHED",
    session: session("aal1"),
    prevState: {
      user,
      profile: user,
      session: session("aal2"),
      assurance: { level: "aal2", required: false },
    },
  });
  assert.equal(next.assurance, null);
  assert.equal(next.profile, null);
  assert.equal(next.shouldCheckSession, true);
});

test("Supabase restores an expired login across restarts with the refreshed MFA level", async () => {
  const values = new Map([[authStorageKey, JSON.stringify(session("aal2", -120))]]);
  const storage = {
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, v),
    removeItem: (k) => values.delete(k),
  };
  let rotations = 0;
  const open = () =>
    createClient("https://example.invalid", "test", {
      auth: {
        storageKey: authStorageKey,
        persistSession: true,
        autoRefreshToken: false,
        storage,
      },
      global: {
        fetch: async (url) => {
          if (String(url).includes("/token?grant_type=refresh_token")) {
            rotations++;
            return Response.json({ ...session("aal2"), refresh_token: "rotated" });
          }
          if (String(url).includes("/logout")) return new Response(null, { status: 204 });
          return Response.json(user);
        },
      },
    }).auth;
  const first = open();
  assert.equal((await first.getSession()).data.session.refresh_token, "rotated");
  const reopened = open();
  assert.equal((await reopened.getSession()).data.session.refresh_token, "rotated");
  assert.equal((await readAssurance(reopened.mfa)).required, false);
  assert.equal(rotations, 1);
  await reopened.signOut({ scope: "local" });
  assert.equal((await open().getSession()).data.session, null);
});
