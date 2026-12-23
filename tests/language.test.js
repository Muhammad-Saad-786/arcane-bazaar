import test from "node:test";
import assert from "node:assert/strict";
import { locales, translate, translations } from "../src/lib/translations.js";

test("all selectable languages have a complete entry for each translated label", () => {
  assert.deepEqual(locales, ["en", "id", "fil", "ms", "ar", "es", "zh"]);
  for (const [key, row] of translations) {
    assert.equal(row.length, locales.length, key);
    for (const locale of locales) assert.ok(translate(key, locale).trim(), key);
  }
  assert.equal(translate("Orders", "ar"), "الطلبات");
  assert.equal(translate("Help center", "es"), "Centro de ayuda");
  assert.equal(translate("Orders", "unknown"), "Orders");
  assert.equal(translate("User-generated title", "zh"), "User-generated title");
});
