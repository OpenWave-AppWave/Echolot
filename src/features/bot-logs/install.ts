import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { connection } from "next/server";
import { NAMED_FOR_AWK } from "./bots";

export const INSTALL_PATH = "/api/ingest/install.sh";
/** The script for a website's own server, with the address it sends to and the bots it lets through. It is the same for everybody and holds no secret. */
export const installText = async (url: string) => (await readFile(join(process.cwd(), "src/features/bot-logs/install.sh"), "utf8")).replace("__ECHOLOT__", () => url).replace("__BOTS__", () => NAMED_FOR_AWK);

/** As text, so that a browser shows it. */
export async function installScript() {
  // The address is known only where the app runs, not where it is built.
  await connection();
  return new Response(await installText(new URL("/api/ingest/logs", process.env.BETTER_AUTH_URL).href), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
