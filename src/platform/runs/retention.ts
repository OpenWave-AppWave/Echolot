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

/**
 * Deletes raw answers of providers older than 24 months, except those point zero stands on, and after 30 days those of no
 * site (lists). The record of each call stays with its cost. The database refuses to delete any other.
 */
export async function dropOldAnswers(atOnce = 1000) {
  for (;;) {
    const { rowCount } = await db.execute(sql`
      delete from raw_response where id in (
        select r.id from raw_response r where (r.site_id is null and r.created_at < now() - interval '30 days')
          or (r.created_at < now() - interval '24 months' and not exists (
            select 1 from run z where z.site_id = r.site_id and z.kind = 'point_zero'
              and r.created_at between z.created_at - interval '8 days' and coalesce(z.finished_at, 'infinity')))
        limit ${atOnce})`);
    if ((rowCount ?? 0) < atOnce) return;
  }
}

/** Forgets when a website was asked last: after a day it holds nobody back. */
export const dropOldTurns = () => db.execute(sql`delete from website_turn where at < now() - interval '1 day'`);
