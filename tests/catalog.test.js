import test from "node:test";
import assert from "node:assert/strict";
import {
  catalogQuery,
  changeQuery,
  available,
  coverImages,
  deliveryLabel,
  searchTerm,
} from "../src/lib/catalog.js";
import { returnTo } from "../src/lib/returnTo.js";
import { summarizeSales } from "../src/lib/sales.js";

test("changing filters resets pagination without losing game or sort", () => {
  const params = new URLSearchParams(
    "game=fortnite&page=5&sort=trending&type=account&featured=true",
  );
  const next = changeQuery(params, { type: "currency", featured: false, search: "A & B" });
  const { filters, currentPage } = catalogQuery(new URLSearchParams(next.toString()));
  assert.equal(currentPage, 1);
  assert.equal(filters.type, "currency");
  assert.equal(filters.game, "fortnite");
  assert.equal(filters.featured, false);
  assert.equal(filters.sortBy, "popular");
  assert.equal(filters.search, "A & B");
  assert.equal(catalogQuery(params).currentPage, 5);
  assert.equal(catalogQuery(new URLSearchParams("page=-2")).currentPage, 1);
});
test("search terms handle punctuation and multilingual titles", () => {
  assert.equal(searchTerm("  (金币), 100%  "), "金币  100");
  assert.equal(searchTerm("plain_name"), "plain name");
});
test("listing images prefer the cover without mutating the source", () => {
  const images = [
    { url: "b", sort_order: 2 },
    { url: "a", sort_order: 1 },
    { url: "c", is_cover: true },
    null,
  ];
  assert.deepEqual(
    coverImages(images).map((i) => i.url),
    ["c", "a", "b"],
  );
  assert.equal(images[0].url, "b");
  assert.equal(deliveryLabel({ delivery_time: "45" }), "45 min");
  assert.equal(deliveryLabel({}), "Ask seller");
});
test("checkout rejects inactive, unapproved, and depleted offers", () => {
  const listing = {
    status: "active",
    approval_status: "approved",
    category: { type: "items" },
    quantity: 1,
  };
  assert.equal(available(listing), true);
  for (const patch of [
    { quantity: 0 },
    { status: "sold" },
    { approval_status: "pending" },
  ]) {
    assert.equal(available({ ...listing, ...patch }), false);
  }
});
test("login keeps the selected package and rejects external return URLs", () => {
  assert.equal(returnTo("/checkout/123?package=2"), "/checkout/123?package=2");
  for (const value of [
    "https://other.invalid",
    "//other.invalid",
    "/\\other.invalid",
    "/\n/other.invalid",
    null,
  ])
    assert.equal(returnTo(value), "/");
});
test("reports count released USD sales on release day", () => {
  const sale = {
    amount: "19.99",
    status: "completed",
    escrow_status: "released",
    currency: "USD",
    buyer_id: "abc",
    escrow_released_at: "2026-12-22T01:00:00Z",
  };
  const report = summarizeSales(
    [
      sale,
      sale,
      { ...sale, status: "disputed" },
      { ...sale, escrow_status: "held" },
      { ...sale, currency: "EUR" },
    ],
    Date.parse("2026-12-22T12:00:00Z"),
  );
  assert.equal(report.days.length, 30);
  assert.equal(report.days.at(-1).cents, 3998);
  assert.equal(report.buyers, 1);
  assert.equal(report.total, 39.98);
});
