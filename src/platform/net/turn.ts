import { setTimeout as pause } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { testWebsitesUrl } from "@/platform/start";

/** A little over a second, as the way to the website is not always as long. */
const GAP_MS = 1100;

/**
 * Waits until the website may be asked again: at most one request a second, whichever run or process asks. A turn is taken
 * when it is used and never reserved, so one that wakes up late does not shorten the next pause.
 */
export async function takeTurn(host: string, signal?: AbortSignal, gapMs = testWebsitesUrl() && host.endsWith(".example") ? 20 : GAP_MS) {
  const name = host.toLowerCase().replace(/^www\./, "");
  for (;;) {
    signal?.throwIfAborted();
    const { rows } = await db.execute<{ wait: number }>(sql`
      with taken as (
        insert into website_turn (host, at) values (${name}, clock_timestamp())
        on conflict (host) do update set at = clock_timestamp() where website_turn.at <= clock_timestamp() - ${gapMs} * interval '1 millisecond'
        returning 1
      )
      select case when exists (select 1 from taken) then 0
        else greatest(1, ${gapMs} - coalesce((select extract(epoch from clock_timestamp() - at) * 1000 from website_turn where host = ${name}), 0)) end::float as wait`);
    if (!rows[0].wait) return;
    await pause(rows[0].wait, undefined, { signal });
  }
}
