import { runCheck, startCheck } from "@/features/answers/server";
import { db } from "@/platform/db/client";
import { current } from "@/platform/providers/openrouter";

const words = (code: string | null) => (code ?? "unknown").replaceAll("_", " ");

/** Whether the chosen model reads answers as a person does. The result is stored like that of a check started in the settings. */
export async function model(command: string | undefined, refuse: (message: string) => number): Promise<number> {
  if (command !== "check") return refuse("unknown command");
  const unfinished = (code: string | null) => (console.error(`the check did not finish: ${words(code)}`), 1);
  const { reading } = await current();
  if (!reading) return unfinished("model_not_chosen");
  const id = await db.transaction((tx) => startCheck(tx, reading, null));
  if (!id) return unfinished("another check is under way");
  // Ctrl+C ends the check as cut off, so that the next one may start.
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  const check = await runCheck(id, stop.signal);
  if (check?.state !== "done") return unfinished(check?.code ?? null);
  const { scores, differences } = check.result!;
  console.log(`${check.model}, instructions ${check.promptVersion}`);
  for (const { job, agreed, of, enough } of scores) console.log(`${job}: ${agreed} of ${of} (${of ? Math.floor((agreed / of) * 100) : 0}%)${enough ? "" : ", too low"}`);
  for (const { number, jobs, problem } of differences) console.log(`  answer ${number}: ${jobs.join(", ")}${problem ? ` (${words(problem)})` : ""}`);
  console.log(check.cost === null ? "cost: not known for every call" : `cost: ${Number(check.cost).toFixed(4)} USD`);
  console.log(check.enough ? "the model may read answers" : "do not use this model: it needs 90% on recommended and on facts");
  return check.enough ? 0 : 2;
}
