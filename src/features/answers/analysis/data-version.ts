import { type SQL, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { together } from "@/platform/db/kept";

// PostgreSQL stamps every row with the transaction that wrote it. How many rows there are and the sum of the stamps change
// with every insert, update and delete, whoever made it, from the moment it is committed.

const site = (siteId: string) => sql`where one.site_id = ${siteId}`;
const ofAnswer = (siteId: string) => sql`join answer on answer.id = one.answer_id where answer.site_id = ${siteId}`;
const ofRun = (siteId: string) => sql`join run on run.id = one.run_id where run.site_id = ${siteId}`;
/** Every table that a report of a run and a comparison read, and its rows about one site. A test holds the list against what they ask. */
export const READ: Record<string, (siteId: string) => SQL> = {
  site: (siteId) => sql`where one.id = ${siteId}`,
  firm: site,
  site_lookalike: site,
  fact: site,
  page_reading: site,
  run: site,
  run_platform: ofRun,
  mention_data: ofRun,
  question: (siteId) => sql`join question_set on question_set.id = one.question_set_id where question_set.site_id = ${siteId}`,
  answer: site,
  answer_ruling: ofAnswer,
  answer_reading: site,
  answer_statement: (siteId) => sql`join answer_reading on answer_reading.id = one.reading_id where answer_reading.site_id = ${siteId}`,
  statement_decision: ofAnswer,
  user: (siteId) => sql`where one.id in (select statement_decision.by from statement_decision join answer on answer.id = statement_decision.answer_id where answer.site_id = ${siteId})`,
};

/**
 * Read as well, and left out of the version: the database refuses to change a source, and it is stored in one transaction
 * with its answer, so the stamp of the answer tells of it. There are by far the most of them.
 */
export const TOLD_BY_ANSWER = "answer_source";

/** What the worker notes about itself in the row of a site, some of it several times a minute. No answer is judged by it. */
const NOTED = ["worker_seen_at", "probed_at", "probe_ms", "corrected_at"];
const STAMPS = sql`count(*) || ':' || coalesce(sum(one.xmin::text::bigint), 0)`;
const CONTENT = sql`md5(string_agg((to_jsonb(one) - ${sql.raw(`array['${NOTED.join("','")}']`)})::text, ''))`;

/** Another one as soon as anything changed that the answers of a site are judged by. */
export const answersVersion = together(async (siteId: string) => {
  const parts = Object.entries(READ).map(([table, about]) => sql`(select ${table === "site" ? CONTENT : STAMPS} from ${sql.identifier(table)} one ${about(siteId)})`);
  const { rows } = await db.execute<{ version: string }>(sql`select concat_ws(' ', ${sql.join(parts, sql`, `)}) as version`);
  return rows[0].version;
});
