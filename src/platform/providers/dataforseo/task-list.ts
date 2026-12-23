import { z } from "zod";
import type { Family } from "./endpoints";
import { type Login, send } from "./http";
import { openAnswer } from "./verdict";

const PAGE = 1000;
/** The list allows 10 requests a minute. */
const PAGES = 5;
const ROW = z.looseObject({ id: z.string(), cost: z.number().nonnegative().optional().catch(undefined), metadata: z.looseObject({ tag: z.string().optional().catch(undefined) }).nullish().catch(null) });

const stamp = (at: Date) => `${at.toISOString().slice(0, 19).replace("T", " ")} +00:00`;

/** What the provider says it got from us between two moments, free of charge. `complete` false: the list goes on or failed. */
export async function listTasks(login: Login, family: Family, from: Date, to: Date) {
  const tasks: { id: string; tag?: string; cost?: number }[] = [];
  for (let page = 0; page < PAGES; page++) {
    const body = [{ datetime_from: stamp(from), datetime_to: stamp(to), limit: PAGE, offset: page * PAGE, sort: "desc", include_metadata: true }];
    const opened = await send(login, `${family}/id_list`, { method: "POST", body }).then(openAnswer, () => null);
    const task = opened && "tasks" in opened ? opened.tasks[0] : undefined;
    // An empty list may come as "no results".
    if (task?.status_code === 40102) return { tasks, complete: true };
    if (task?.status_code !== 20000) return { tasks, complete: false };
    const rows = task.result ?? [];
    for (const row of rows) {
      const parsed = ROW.safeParse(row).data;
      if (parsed) tasks.push({ id: parsed.id, tag: parsed.metadata?.tag, cost: parsed.cost });
    }
    if (rows.length < PAGE) return { tasks, complete: true };
  }
  return { tasks, complete: false };
}
