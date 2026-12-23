import test from "node:test";
import assert from "node:assert/strict";
import { verifiedSeller, chatWarning } from "../src/lib/safety.js";

test("seller access requires all Persona profile checks", () => {
  const profile = {
    role: "seller",
    verified_seller: true,
    kyc_verified: true,
    kyc_provider: "persona",
    banned: false,
  };
  assert.equal(verifiedSeller(profile), true);
  for (const change of [
    { role: "buyer" },
    { role: "admin" },
    { kyc_verified: false },
    { verified_seller: false },
    { banned: true },
    { kyc_provider: null },
  ])
    assert.equal(verifiedSeller({ ...profile, ...change }), false);
  assert.equal(verifiedSeller(null), false);
});
test("chat prompts distinguish recovery codes, payments and links", () => {
  assert.match(chatWarning("Send your verification code"), /sign-in/);
  assert.match(chatWarning("pay me directly via pay\u200bpal"), /checkout/);
  assert.match(chatWarning("https://example.org"), /links/);
  assert.match(chatWarning("Message me on Telegram"), /links/);
  assert.equal(chatWarning("When can you deliver my top-up?"), "");
});
