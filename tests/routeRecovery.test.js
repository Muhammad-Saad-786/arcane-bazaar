import test from "node:test";
import assert from "node:assert/strict";
import { recoverRouteAsset } from "../src/lib/routeRecovery.js";

test("stale route recovery retries once and leaves unrelated errors alone", () => {
  let timestamp = null;
  let reloads = 0;
  const browser = {
    navigator: { onLine: true },
    sessionStorage: {
      getItem: () => timestamp,
      setItem: (_, value) => { timestamp = value; },
    },
    location: { reload: () => reloads++ },
  };
  const failure = new TypeError("Failed to fetch dynamically imported module: /assets/old.js");
  assert.equal(recoverRouteAsset(new TypeError("Failed to fetch"), browser), false);
  assert.equal(recoverRouteAsset(failure, browser), true);
  assert.equal(recoverRouteAsset(failure, browser), false);
  timestamp = null;
  browser.navigator.onLine = false;
  assert.equal(recoverRouteAsset(failure, browser), false);
  browser.navigator.onLine = true;
  browser.sessionStorage = null;
  assert.equal(recoverRouteAsset(failure, browser), false);
  assert.equal(reloads, 1);
});
