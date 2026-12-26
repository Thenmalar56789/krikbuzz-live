import { createClient } from "redis";
import { randomUUID } from "node:crypto";

const channel = "krikbuzz:realtime:v1";
const instanceId = randomUUID();
let publisher;
let subscriber;
let initialized = false;

function logRedisError(error) {
  console.error("Redis Pub/Sub error:", error.message);
}

export function initializeRedisPubSub(onRemoteEvent) {
  const redisUrl = process.env.REDIS_URL;

  if (!redisUrl) {
    console.warn("REDIS_URL is not configured; WebSocket broadcasts are process-local");
    return;
  }

  publisher = createClient({
    url: redisUrl,
    socket: {
      reconnectStrategy: retries => Math.min(retries * 1000, 30000)
    }
  });
  subscriber = publisher.duplicate();

  publisher.on("error", logRedisError);
  subscriber.on("error", logRedisError);

  subscriber.connect()
    .then(() => subscriber.subscribe(channel, message => {
      let envelope;

      try {
        envelope = JSON.parse(message);
      } catch (error) {
        console.error("Ignoring invalid Redis event:", error.message);
        return;
      }

      if (envelope.originId !== instanceId && envelope.event?.match_id) {
        onRemoteEvent(envelope.event);
      }
    }))
    .then(() => {
      initialized = true;
      console.log("Redis Pub/Sub subscriber ready");
    })
    .catch(error => {
      logRedisError(error);
    });

  publisher.connect()
    .then(() => {
      console.log("Redis Pub/Sub publisher ready");
    })
    .catch(logRedisError);
}

export async function publishRealtimeEvent(event) {
  if (!publisher?.isReady) return false;

  try {
    await publisher.publish(channel, JSON.stringify({
      originId: instanceId,
      event
    }));
    return true;
  } catch (error) {
    logRedisError(error);
    return false;
  }
}

export function isRedisPubSubReady() {
  return Boolean(publisher?.isReady && initialized);
}

export async function closeRedisPubSub() {
  const clients = [publisher, subscriber].filter(client => client?.isOpen);
  initialized = false;
  await Promise.all(clients.map(client => client.close()));
}
