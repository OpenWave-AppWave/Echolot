import { writeFile } from "node:fs/promises";
import { PgBoss } from "pg-boss";
import { CHECK_SECONDS, MODEL_CHECK, runCheck } from "@/features/answers/server";
import { planBing, planSubmissions } from "@/features/bing/server";
import { dropOldHits, lookAfterLogs } from "@/features/bot-logs/server";
import { planCycles, watchUptime } from "@/features/cycles/server";
import { hourlyGoogle } from "@/features/google/server";
import { sortByRules } from "@/features/questions/server";
import { recountOld } from "@/features/score-report/server";
import { planArticles } from "@/features/articles/server";
import { planListings } from "@/features/listing/server";
import { planLinks } from "@/features/links/server";
import { planKeywords, planPositions } from "@/features/search/server";
import { db, withoutQueryValues } from "@/platform/db/client";
import type { RunKind } from "@/platform/db/schema";
import { collectOrders, correctCosts } from "@/platform/providers/dataforseo";
import { endDeadCalls } from "@/platform/providers/openrouter";
import { executeRun, failRun } from "@/platform/runs/execute-run";
import { dropOldAnswers, dropOldTurns, foldOldEvents } from "@/platform/runs/retention";
import { resumeRuns, startDuePlans } from "@/platform/runs/start-run";
import { reportWorker } from "@/platform/runs/status";
import { DEAD_RUNS, queueOf, RUN_QUEUE } from "@/platform/runs/steps";
import { checkEnvironment, testRunsAllowed } from "@/platform/start";
import { afterChange, CHECK_CHANGES, react } from "./reactions";
import { RUNS, SCORING } from "./runs";

// Background work runs here, in the same image as the web app.
checkEnvironment("worker");
const startedAt = new Date();

// Looks for runs of a killed worker every 15 s: with the heartbeat of a run, the next worker has them within a minute.
const boss = new PgBoss({ connectionString: process.env.DATABASE_URL!, superviseIntervalSeconds: 15, monitorIntervalSeconds: 15 });
boss.on("error", (error) => console.error("pg-boss error", error instanceof Error ? error.message : error));
await boss.start();

// The queue keeps the error of a failed job, so a failed query leaves its values out.
// A run ends or is given back between two units when the worker stops; the next worker goes on from the last stored one.
const stopping = new AbortController();
await boss.createQueue(DEAD_RUNS);
await boss.work<{ runId: string }>(DEAD_RUNS, async ([job]) => withoutQueryValues(failRun(job.data.runId)));
for (const kind of Object.keys(RUNS) as RunKind[]) {
  const queue = queueOf(kind);
  await boss.createQueue(queue, RUN_QUEUE);
  await boss.updateQueue(queue, RUN_QUEUE);
  await boss.work<{ runId: string }>(queue, { localConcurrency: 4 }, async ([job]) => withoutQueryValues(executeRun(job.data.runId, RUNS, AbortSignal.any([job.signal, stopping.signal]))));
}
// A comparison of a model with a person, started in the settings. It is paid, so nobody but a person starts it again.
await boss.createQueue(MODEL_CHECK, { retryLimit: 0, expireInSeconds: CHECK_SECONDS });
await boss.work<{ id: string }>(MODEL_CHECK, async ([job]) => void (await withoutQueryValues(runCheck(job.data.id, AbortSignal.any([job.signal, stopping.signal])))));
const RETENTION = "retention";
await boss.createQueue(RETENTION);
await boss.work(RETENTION, async () => {
  await withoutQueryValues(foldOldEvents());
  await withoutQueryValues(dropOldAnswers());
  await withoutQueryValues(dropOldTurns());
  await withoutQueryValues(dropOldHits());
  await withoutQueryValues(correctCosts());
});
// A worker that was off at that hour does it when it is back.
await boss.schedule(RETENTION, "40 3 * * *", null, { tz: "Europe/Warsaw", missed: "once" });
// Whether access that was asked for has been given.
const GOOGLE_ACCESS = "google-access";
await boss.createQueue(GOOGLE_ACCESS);
await boss.work(GOOGLE_ACCESS, async () => withoutQueryValues(hourlyGoogle()));
await boss.schedule(GOOGLE_ACCESS, "17 * * * *");
// Plans the next reading of the phrases that are followed, of the listing, the next look at the places for links, for approved articles, and the next list of new topics.
const POSITIONS = "positions";
await boss.createQueue(POSITIONS);
await boss.work(POSITIONS, async () => {
  await withoutQueryValues(planPositions());
  await withoutQueryValues(planListings());
  await withoutQueryValues(planLinks());
  await withoutQueryValues(planArticles());
  await withoutQueryValues(planKeywords());
});
await boss.schedule(POSITIONS, "5 * * * *");
// The same for Bing, where it is connected, and for telling search engines about changed pages.
const BING = "bing";
await boss.createQueue(BING);
await boss.work(BING, async () => {
  await withoutQueryValues(planBing());
  await withoutQueryValues(planSubmissions());
});
await boss.schedule(BING, "9 * * * *");
// The addresses bots come from, once a day, and what is in doubt after an upload.
const BOT_LOGS = "bot-logs";
await boss.createQueue(BOT_LOGS);
await boss.work(BOT_LOGS, async () => withoutQueryValues(lookAfterLogs()));
await boss.schedule(BOT_LOGS, "*/5 * * * *");
// A new instance takes no log before it has them.
await boss.send(BOT_LOGS);
// Plans the next measurement and the daily look, and visits the home pages.
const WATCH = "watch";
await boss.createQueue(WATCH);
await boss.work(WATCH, async () => {
  await withoutQueryValues(planCycles());
  await withoutQueryValues(watchUptime());
});
await boss.schedule(WATCH, "*/5 * * * *");
// After a change on a website; once after a start for what changed while no worker ran.
await boss.createQueue(CHECK_CHANGES);
await boss.work<{ siteId?: string } | null>(CHECK_CHANGES, async ([job]) => withoutQueryValues(afterChange(boss, job.data?.siteId)));
await boss.send(CHECK_CHANGES);
// Once after a start: questions are sorted by today's rules and results that older rules counted are counted again, from
// what is stored alone.
const RECOUNT = "recount";
await boss.createQueue(RECOUNT);
await boss.work(RECOUNT, async () => {
  await withoutQueryValues(sortByRules());
  await withoutQueryValues(recountOld(SCORING));
});
await boss.send(RECOUNT);
console.log("worker ready");

// Real providers take their time; the fake ones of the tests have answered already.
const ROUND_MS = testRunsAllowed() ? 2_000 : 30_000;

// Every 30 s: to the database for the instance card, then to a file for the container healthcheck (compose.yaml).
let lastEvent: number | null = null;
const HEARTBEAT_FILE = "/tmp/worker-heartbeat";
async function heartbeat() {
  try {
    await reportWorker(startedAt);
    await writeFile(HEARTBEAT_FILE, new Date().toISOString());
  } catch {
    return console.error("worker heartbeat failed: the database does not answer");
  }
  const failed = (what: string) => (error: unknown) => console.error(`${what}: ${error instanceof Error ? error.name : "error"}`);
  await withoutQueryValues(react(boss, lastEvent)).then((seen) => void (lastEvent = seen), failed("changes not reacted to"));
  await startDuePlans(boss).catch(failed("planned runs not started"));
  // Before the runs are looked at: a pause that ends here lets them go on.
  await withoutQueryValues(endDeadCalls()).catch(failed("dead calls not ended"));
  await resumeRuns(boss).catch(failed("waiting runs not resumed"));
}
await heartbeat();
let beat: Promise<void> | undefined;
const heartbeatTimer = setInterval(() => void (beat ??= heartbeat().finally(() => (beat = undefined))), ROUND_MS);

// What was ordered from a provider's queue is fetched here, one round at a time, whether or not its run is looked at.
let round: Promise<void> | undefined;
const collect = () => {
  round ??= withoutQueryValues(collectOrders())
    .catch((error: unknown) => console.error(`orders not collected: ${error instanceof Error ? error.name : "error"}`))
    .finally(() => (round = undefined));
};
collect();
const collectTimer = setInterval(collect, ROUND_MS);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    console.log(`${signal} received, stopping worker`);
    clearInterval(heartbeatTimer);
    clearInterval(collectTimer);
    stopping.abort();
    // Less than stop_grace_period in compose.yaml. Usually a second: only a paid call already sent is waited for, up to its
    // 150 s, because its answer would be lost.
    await boss.stop({ timeout: 165_000 });
    // A round holds nothing that cannot be fetched again.
    await Promise.race([round, new Promise((done) => setTimeout(done, 10_000).unref())]);
    await db.$client.end();
  });
}
