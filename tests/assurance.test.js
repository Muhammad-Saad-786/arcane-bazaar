import test from "node:test";
import assert from "node:assert/strict";
import { readAssurance, verifyCode } from "../src/lib/assurance.js";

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
