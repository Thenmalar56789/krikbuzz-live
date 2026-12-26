import assert from "node:assert/strict";
import test from "node:test";

import { notifyWicket } from "../src/services/push.service.js";

test("notifyWicket suppresses duplicate deliveries and removes expired 410/404 subscriptions", async () => {
  const claimed = new Set();
  const subscriptions = [
    { endpoint: "https://push.example/valid", user_id: "u1", subscription: { endpoint: "https://push.example/valid" } },
    { endpoint: "https://push.example/expired", user_id: "u2", subscription: { endpoint: "https://push.example/expired" } },
    { endpoint: "https://push.example/missing", user_id: "u3", subscription: { endpoint: "https://push.example/missing" } }
  ];
  const deleted = [];
  const sent = [];

  const fakePool = {
    async query(sql, values) {
      if (sql.includes("SELECT endpoint, user_id, subscription")) {
        return { rows: subscriptions, rowCount: subscriptions.length };
      }
      if (sql.includes("INSERT INTO wicket_notification_deliveries")) {
        const key = `${values[0]}:${values[1]}:${values[2]}`;
        if (claimed.has(key)) return { rows: [], rowCount: 0 };
        claimed.add(key);
        return { rows: [{ endpoint: values[2] }], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM push_subscriptions")) {
        deleted.push({ endpoint: values[0], userId: values[1] });
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };

  const fakeWebPush = {
    async sendNotification(subscription, payload) {
      const parsed = JSON.parse(payload);
      sent.push({ endpoint: subscription.endpoint, seq: parsed.seq });
      if (subscription.endpoint.endsWith("/expired")) {
        const err = new Error("Subscription expired");
        err.statusCode = 410;
        throw err;
      }
      if (subscription.endpoint.endsWith("/missing")) {
        const err = new Error("Subscription not found");
        err.statusCode = 404;
        throw err;
      }
    }
  };

  await notifyWicket({ match_id: "demo", seq: 42 }, { pool: fakePool, webpush: fakeWebPush });
  assert.equal(sent.length, 3);
  assert.deepEqual(deleted, [
    { endpoint: "https://push.example/expired", userId: "u2" },
    { endpoint: "https://push.example/missing", userId: "u3" }
  ]);

  // Second call for same delivery must be suppressed for all claimed endpoints
  await notifyWicket({ match_id: "demo", seq: 42 }, { pool: fakePool, webpush: fakeWebPush });
  assert.equal(sent.length, 3);
});
