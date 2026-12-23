import { writeFile } from "node:fs/promises";
import { PgBoss } from "pg-boss";
import { db } from "@/platform/db/client";
import { reportWorker } from "@/platform/runs/status";
import { checkEnvironment } from "@/platform/start";

// Background work runs here, in the same image as the web app.
checkEnvironment("worker");
const startedAt = new Date();

const boss = new PgBoss(process.env.DATABASE_URL!);
boss.on("error", (error) => console.error("pg-boss error", error instanceof Error ? error.message : error));
await boss.start();
console.log("worker ready");

// Every 30 s: to the database for the instance card, then to a file for the container healthcheck (compose.yaml).
const HEARTBEAT_FILE = "/tmp/worker-heartbeat";
async function heartbeat() {
  try {
    await reportWorker(startedAt);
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
