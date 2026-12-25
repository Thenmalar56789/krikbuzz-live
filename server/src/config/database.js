import pg from "pg";
import dotenv from "dotenv";
import fs from "node:fs";

dotenv.config();

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is missing");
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

  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL error:", error.message);
});

export default pool;