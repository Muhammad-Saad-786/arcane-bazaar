import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeJwtAal,
  extractVerifiedTotpFactors,
  hasStoredRefreshSession,
  isJwtUnexpired,
  readAssurance,
  resolveAuthTransition,
  verifyCode,
} from "../src/lib/assurance.js";

function makeJwt(payload) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}.sig`;
}

const stub = (currentLevel, all) => ({
  getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel } }),
  listFactors: async () => ({ data: { all } }),
});
const enrolled = { id: "id", factor_type: "totp", status: "verified" };
test("sign-in challenges verified factors and ignores unfinished setup", async () => {
  assert.equal((await readAssurance(stub("aal1", []))).required, false);
  assert.equal(
    (await readAssurance(stub("aal1", [{ ...enrolled, status: "unverified" }]))).required,
    false,
  );
  assert.equal((await readAssurance(stub("aal1", [enrolled]))).required, true);
  assert.equal((await readAssurance(stub("aal2", [enrolled]))).required, false);
  const phone = await readAssurance(stub("aal1", [{ ...enrolled, factor_type: "phone" }]));
  assert.equal(phone.required, true);
  assert.equal(phone.factors.length, 0);
});
test("unknown session and factor failures do not grant access", async () => {
  await assert.rejects(readAssurance(stub(null, [])), /Session unavailable/);
  await assert.rejects(readAssurance(stub("aal1", null)), /Factors unavailable/);
});
test("authenticator verification uses the SDK and rejects malformed or failed codes", async () => {
  let calls = 0;
  const mfa = {
    challengeAndVerify: async ({ factorId, code }) => {
      calls++;
      return factorId === "id" && code === "012345" ? { data: {} } : { error: {} };
    },
  };
  assert.equal(await verifyCode(mfa, "id", "12345"), false);
  assert.equal(calls, 0);
  assert.equal(await verifyCode(mfa, "id", "123456"), false);
  assert.equal(await verifyCode(mfa, "id", "012345"), true);
});

test("JWT helpers decode AAL, expiry, factors, and stored refresh sessions safely", () => {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const pastExp = Math.floor(Date.now() / 1000) - 60;
  const aal2Jwt = makeJwt({ aal: "aal2", exp: futureExp });
  const expiredJwt = makeJwt({ aal: "aal2", exp: pastExp });

  assert.equal(decodeJwtAal(aal2Jwt), "aal2");
  assert.equal(decodeJwtAal("invalid"), null);
  assert.equal(isJwtUnexpired(aal2Jwt), true);
  assert.equal(isJwtUnexpired(expiredJwt), false);

  const factors = extractVerifiedTotpFactors({
    factors: [
      { id: "f1", factor_type: "totp", status: "verified", friendly_name: "Phone" },
      { id: "f2", factor_type: "totp", status: "unverified", friendly_name: "Draft" },
      { id: "f3", factor_type: "phone", status: "verified", friendly_name: "SMS" },
    ],
  });
  assert.deepEqual(factors, [{ id: "f1", name: "Phone" }]);

  const store = {
    getItem: (k) =>
      k === "zaza-auth-token"
        ? JSON.stringify({ access_token: aal2Jwt, refresh_token: "rt-live" })
        : null,
  };
  assert.equal(hasStoredRefreshSession(store, "zaza-auth-token"), true);
  assert.equal(hasStoredRefreshSession(store, "other-key"), false);
  assert.equal(hasStoredRefreshSession({ getItem: () => "{bad-json" }), false);
});

test("resolveAuthTransition preserves verified AAL2 sessions across tab focus, token rotation, and MFA verify", () => {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const token1 = makeJwt({ aal: "aal2", exp: futureExp });
  const token2 = makeJwt({ aal: "aal2", exp: futureExp + 100 });
  const user = {
    id: "u1",
    factors: [{ id: "f1", factor_type: "totp", status: "verified", friendly_name: "Auth" }],
  };
  const profile = { id: "u1", role: "admin" };
  const verifiedAssurance = { level: "aal2", required: false, error: false, factors: [{ id: "f1", name: "Auth" }] };

  // 1. Right after MFA_CHALLENGE_VERIFIED, initializing stays true until profile loads (no "Profile unavailable" flash).
  const afterMfa = resolveAuthTransition({
    event: "MFA_CHALLENGE_VERIFIED",
    session: { access_token: token1, user },
    prevState: {
      user,
      session: { access_token: makeJwt({ aal: "aal1", exp: futureExp }), user },
      profile: null,
      assurance: { level: "aal1", required: true, factors: [{ id: "f1", name: "Auth" }] },
    },
  });
  assert.equal(afterMfa.assurance.required, false);
  assert.equal(afterMfa.assurance.level, "aal2");
  assert.equal(afterMfa.initializing, true);
  assert.equal(afterMfa.shouldCheckSession, true);

  // 2. Tab focus re-emitting SIGNED_IN with the exact same verified token does not wipe state or re-query.
  const onTabFocus = resolveAuthTransition({
    event: "SIGNED_IN",
    session: { access_token: token1, user },
    prevState: { user, session: { access_token: token1, user }, profile, assurance: verifiedAssurance },
  });
  assert.equal(onTabFocus.assurance.required, false);
  assert.equal(onTabFocus.profile, profile);
  assert.equal(onTabFocus.initializing, false);
  assert.equal(onTabFocus.shouldCheckSession, false);

  // 3. Background TOKEN_REFRESHED preserves verified AAL2 & profile while quietly re-checking.
  const onRefresh = resolveAuthTransition({
    event: "TOKEN_REFRESHED",
    session: { access_token: token2, user },
    prevState: { user, session: { access_token: token1, user }, profile, assurance: verifiedAssurance },
  });
  assert.equal(onRefresh.assurance.required, false);
  assert.equal(onRefresh.profile, profile);
  assert.equal(onRefresh.initializing, false);
  assert.equal(onRefresh.shouldCheckSession, true);
});
