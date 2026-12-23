import { sql } from "drizzle-orm";
import { db } from "@/platform/db/client";

const AT_ONCE = 10_000;

/**
 * Replaces events older than 12 months with how many of each kind a day had, in the site's time zone. Those of point zero
 * stay for good. A batch is counted and deleted in one statement, so stopping it half way loses and doubles nothing.
 */
export async function foldOldEvents(atOnce = AT_ONCE) {
  for (;;) {
    const { rows } = await db.execute<{ gone: number }>(sql`
      with old as (
        select e.id from run_event e left join run r on r.id = e.run_id
        where e.at < now() - interval '12 months' and r.kind is distinct from 'point_zero' order by e.id limit ${atOnce}
      ), gone as (
        delete from run_event e using old where e.id = old.id returning e.site_id, e.type, e.at
      ), counted as (
        insert into run_event_daily (site_id, day, type, count)
        select g.site_id, (g.at at time zone s.time_zone)::date, g.type, count(*)::int from gone g join site s on s.id = g.site_id group by 1, 2, 3
        on conflict (site_id, day, type) do update set count = run_event_daily.count + excluded.count
      )
      select count(*)::int as gone from gone`);
    if (rows[0].gone < atOnce) return;
  }
}
