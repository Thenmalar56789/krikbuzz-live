import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import http from "http";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import authRoutes from "./routes/auth.routes.js";
import matchesRoutes from "./routes/matches.routes.js";
import pushRoutes from "./routes/push.routes.js";
import { startSimulator, stopSimulator } from "./simulator/simulator.js";
import { initializeWebSocket } from "./websocket/websocket.server.js";
import { broadcastRemoteEvent } from "./websocket/hub.js";
import { closeRedisPubSub, initializeRedisPubSub } from "./websocket/redis-pubsub.js";
import { initializeFeatureSchema } from "./db/feature-schema.js";
import pool from "./config/database.js";
import { validateEnvironment } from "./config/validateEnvironment.js";

dotenv.config();

const app = express();

app.use(cors({
  origin: process.env.CLIENT_URL || "http://localhost:5173"
}));

app.use(express.json({ limit: "100kb" }));

app.use((error, req, res, next) => {
  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body" });
  }
  return next(error);
});

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  } catch (error) {
    console.error("Health check database query failed:", error.message);
    res.status(503).json({ status: "unavailable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/matches", matchesRoutes);
app.use("/api/push", pushRoutes);

const clientBuildPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../client/dist"
);

if (existsSync(clientBuildPath)) {
  app.use(express.static(clientBuildPath));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api") || req.path === "/ws") {
      return next();
    }

    res.sendFile(path.join(clientBuildPath, "index.html"), error => {
      if (error) next(error);
    });
  });
}

const server = http.createServer(app);

initializeWebSocket(server);

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    validateEnvironment();
    await initializeFeatureSchema(pool);
    initializeRedisPubSub(broadcastRemoteEvent);

    server.listen(PORT, () => {
      console.log(`Krikbuzz backend running on port ${PORT}`);

      if (process.env.SIMULATOR_ENABLED === "false") {
        console.log("Simulator disabled on this instance (SIMULATOR_ENABLED=false)");
        return;
      }

      startSimulator().catch(error => {
        console.error("Simulator startup failed:", error.message);
        server.close(() => process.exit(1));
      });
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down gracefully`);
  stopSimulator();
  await closeRedisPubSub().catch(error => {
    console.error("Redis shutdown failed:", error.message);
  });
  await new Promise(resolve => server.close(resolve));
  await pool.end().catch(error => {
    console.error("PostgreSQL pool shutdown failed:", error.message);
  });
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

startServer();