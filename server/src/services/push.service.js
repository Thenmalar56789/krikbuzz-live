import * as webpush from "web-push";
import pool from "../config/database.js";

let vapidConfigured = false;
let missingVapidWarningLogged = false;

function configureVapid() {
  if (vapidConfigured) return true;

  const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;

  if (!VAPID_SUBJECT || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return false;
  }

  webpush.setVapidDetails(
    VAPID_SUBJECT,
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
  vapidConfigured = true;
  return true;
}

export function getVapidPublicKey() {
  if (!configureVapid()) {
    throw new Error("Web Push is not configured");
  }

  return process.env.VAPID_PUBLIC_KEY;
}

export async function savePushSubscription(userId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error("Invalid push subscription");
  }

  await pool.query(`
    INSERT INTO push_subscriptions (endpoint, user_id, subscription)
    VALUES ($1,$2,$3::jsonb)
    ON CONFLICT (endpoint)
    DO UPDATE SET user_id = EXCLUDED.user_id,
                  subscription = EXCLUDED.subscription,
                  updated_at = NOW()
  `, [subscription.endpoint, String(userId), JSON.stringify(subscription)]);
}

export async function deletePushSubscription(userId, endpoint, database = pool) {
  await database.query(
    "DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2",
    [endpoint, String(userId)]
  );
}

export async function notifyWicket(ball, dependencies = {}) {
  const database = dependencies.pool || pool;
  const sender = dependencies.webpush || webpush;
  if (!dependencies.webpush && !configureVapid()) {
    if (!missingVapidWarningLogged) {
      console.warn("Wicket push notifications are disabled: VAPID is not configured");
      missingVapidWarningLogged = true;
    }
    return;
  }

  const subscriptions = await database.query(
    "SELECT endpoint, user_id, subscription FROM push_subscriptions"
  );
  const payload = JSON.stringify({
    title: "Wicket!",
    body: `A wicket fell in the demo match (delivery ${ball.seq}).`,
    matchId: ball.match_id,
    seq: Number(ball.seq)
  });

  for (const row of subscriptions.rows) {
    const claim = await database.query(`
      INSERT INTO wicket_notification_deliveries (match_id, seq, endpoint)
      VALUES ($1,$2,$3)
      ON CONFLICT DO NOTHING
      RETURNING endpoint
    `, [ball.match_id, ball.seq, row.endpoint]);

    if (!claim.rowCount) continue;

    try {
      await sender.sendNotification(row.subscription, payload);
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await deletePushSubscription(row.user_id, row.endpoint, database);
      }
      const status = typeof error.statusCode === "number" ? ` [HTTP ${error.statusCode}]` : "";
      console.error(`Wicket push delivery failed${status}:`, error.message);
    }
  }
}
