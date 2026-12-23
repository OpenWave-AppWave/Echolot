import { writeFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { db } from "@/platform/db/client";

// Background work runs here, in the same image as the web app.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");

const boss = new PgBoss(databaseUrl);
boss.on("error", (error) => console.error("pg-boss error", error instanceof Error ? error.message : error));
await boss.start();
console.log("worker ready");

// Heartbeat for the container healthcheck (compose.yaml): rewritten every 30 s while the database answers.
const HEARTBEAT_FILE = "/tmp/worker-heartbeat";
async function heartbeat() {
  try {
    await db.execute(sql`select 1`);
    await writeFile(HEARTBEAT_FILE, new Date().toISOString());
  } catch {
    console.error("worker heartbeat failed: the database does not answer");
  }
}
await heartbeat();
const heartbeatTimer = setInterval(heartbeat, 30_000);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    console.log(`${signal} received, stopping worker`);
    clearInterval(heartbeatTimer);
    await boss.stop();
    await db.$client.end();
  });
}
