import { PgBoss } from "pg-boss";

let started: Promise<PgBoss> | undefined;

async function start() {
  // The worker installs and tends the queue's tables; the web app only puts work in.
  const boss = new PgBoss({ connectionString: process.env.DATABASE_URL, max: 2, migrate: false, createSchema: false, supervise: false, schedule: false });
  boss.on("error", (error) => console.error(`queue: ${error instanceof Error ? error.name : "error"}`));
  try {
    return await boss.start();
  } catch (error) {
    await boss.stop({ graceful: false }).catch(() => {});
    throw error;
  }
}

/** The web app's one connection to the queue. Fails until the worker has run once; a failure is not kept. */
export function queue(): Promise<PgBoss> {
  started ??= start().catch((error: unknown) => {
    started = undefined;
    throw error;
  });
  return started;
}
