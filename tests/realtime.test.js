import test from "node:test";
import assert from "node:assert/strict";
import { watchRows } from "../src/lib/realtime.js";

function mockClient() {
  const channels = [];
  const removed = [];
  return {
    channels,
    removed,
    channel(topic) {
      const channel = {
        topic,
        handlers: [],
        on(type, config, receive) {
          if (type === "system") {
            this.system = receive;
            return this;
          }
          this.handlers.push({ type, config, receive });
          return this;
        },
        subscribe(status) {
          this.status = status;
          return this;
        },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) {
      removed.push(channel);
    },
  };
}

test("order listeners scope INSERT and UPDATE to one participant and resync on rejoin", () => {
  const client = mockClient();
  const events = [];
  let joins = 0;
  watchRows(
    client,
    "orders",
    "buyer_id",
    "buyer",
    (event) => events.push(event),
    () => joins++,
  );
  const [channel] = client.channels;
  assert.deepEqual(
    channel.handlers.map((h) => h.config.event),
    ["INSERT", "UPDATE"],
  );
  for (const { type, config, receive } of channel.handlers) {
    assert.equal(type, "postgres_changes");
    assert.equal(config.schema, "public");
    assert.equal(config.table, "orders");
    assert.equal(config.filter, "buyer_id=eq.buyer");
    receive({ new: { buyer_id: "other" } });
    receive({ new: { buyer_id: "buyer" } });
  }
  channel.system({ extension: "postgres_changes", status: "ok" });
  channel.system({ extension: "postgres_changes", status: "error" });
  channel.system({ extension: "system", status: "ok" });
  channel.system({ extension: "postgres_changes", status: "ok" });
  assert.equal(joins, 2);
  assert.equal(events.length, 2);
});

test("a rapid chat remount ignores old joins and messages while removal is pending", () => {
  const client = mockClient();
  const calls = [];
  const start = () =>
    watchRows(
      client,
      "messages",
      "order_id",
      "order",
      () => calls.push("message"),
      () => calls.push("join"),
      ["INSERT"],
    );
  const stop = start();
  stop();
  stop();
  start();
  const [first, second] = client.channels;
  assert.notEqual(first.topic, second.topic);
  assert.deepEqual(client.removed, [first]);
  for (const channel of client.channels) {
    channel.system({ extension: "postgres_changes", status: "ok" });
    assert.equal(channel.handlers.length, 1);
    channel.handlers[0].receive({ new: { order_id: "order" } });
  }
  assert.deepEqual(calls, ["join", "message"]);
});
