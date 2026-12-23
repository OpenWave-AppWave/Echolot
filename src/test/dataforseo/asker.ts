import { db } from "@/platform/db/client";
import { askNow } from "@/platform/providers/dataforseo";

// One of two processes of processes.db.test.ts: asks 50 questions both of them ask, and 50 of its own, all at once.
const [siteId, name] = process.argv.slice(2);
const ask = (keyword: string) => askNow({ endpoint: "google_results", params: { keyword, location_code: 2616, language_code: "pl", device: "mobile", depth: 10, load_async_ai_overview: false }, rhythm: "daily" }, { siteId });
const answers = await Promise.all(Array.from({ length: 50 }, (_, i) => [ask(`wspolne ${i}`), ask(`${name} ${i}`)]).flat());
console.log(answers.filter(({ state }) => state === "done").length);
await db.$client.end();
