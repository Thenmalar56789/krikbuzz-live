import pg from "pg";
import dotenv from "dotenv";
import fs from "node:fs";

dotenv.config();

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is missing");
}

const maxConnections = Number(process.env.DATABASE_POOL_MAX || 5);
if (!Number.isSafeInteger(maxConnections) || maxConnections < 1 || maxConnections > 5) {
  throw new Error("DATABASE_POOL_MAX must be an integer between 1 and 5");
}

const caCertificate = fs.readFileSync(
  new URL("../../certs/supabase-ca.crt", import.meta.url),
  "utf8"
);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,

  ssl: {
    ca: caCertificate,
    rejectUnauthorized: true
  },

  max: maxConnections,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL error:", error.message);
});

pool.on("connect", client => {
  client.on("error", error => {
    console.error("Unexpected PostgreSQL client error:", error.message);
  });
});

export default pool;