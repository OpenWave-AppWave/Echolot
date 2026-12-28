import type { Page } from "@playwright/test";
import { createMember, expect, hydrated, signIn, sql, toast } from "./fixtures";

// The websites are invented in src/test/websites/websites.ts; the fake DataForSEO and OpenRouter read the same ones.
export const FAKE = `http://127.0.0.1:${process.env.E2E_FAKE_PORT ?? 3009}`;
const HOSTS = ["ogrody.example", "kowalski.example", "skrypt.example", "brama.example", "bezmapy.example", "studio.example", "zgubiona.example", "wzor.example", "wpis.example"];
export const forget = () => sql(`delete from site where host in (${HOSTS.map((host) => `'${host}'`).join(", ")}); delete from source_domain where host like '%.example'; delete from app_setting where name in ('dataforseo', 'dataforseo_balance', 'openrouter'); delete from provider_error where provider in ('dataforseo', 'openrouter')`);

/** A model saved for reading, without the paid check that the screen asks for first. */
export const chooseModel = (id: string, canonical: string) => sql(`update app_setting set value = jsonb_set(value::jsonb, '{reading}', '${JSON.stringify({ id, canonical, reasoning: true, expires: null })}')::text where name = 'openrouter'`);

/** Both tools connected, as an admin does it on the screen. */
export async function connected(page: Page) {
  const admin = createMember("recognition");
  await signIn(page, admin, { path: "/settings/tools" });
  await page.getByLabel("API login").fill("tests@example.com");
  await page.getByLabel("API password").fill("invented-password-1");
  const data = page.getByRole("region", { name: "DataForSEO", exact: true });
  await data.getByLabel("Your Echolot password").fill(admin.password);
  await data.getByRole("button", { name: "Check and save" }).click();
  await expect(data.getByText("$32.95")).toBeVisible();
  const model = page.getByRole("region", { name: "OpenRouter", exact: true });
  await model.getByLabel("API key").fill("invented-key-1");
  await model.getByLabel("Your Echolot password").fill(admin.password);
  await model.getByRole("button", { name: "Check and save" }).click();
  await expect(model.getByRole("button", { name: "Change: OpenRouter" })).toBeVisible();
  chooseModel("anthropic/claude-sonnet-5.6", "anthropic/claude-sonnet-5.6-20261221");
}

/** An address, read until its profile can be saved: as it was read, or once what is missing is typed in. */
export async function add(page: Page, address: string) {
  await page.goto("/sites/new");
  await page.getByLabel("Address of the website").fill(address);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^(All of it is right|Save the profile)$/ })).toBeVisible({ timeout: 60_000 });
}

/** Step 3 of a new site, left for later, up to the questions. */
export async function skipData(page: Page) {
  await page.getByRole("link", { name: "Next: connect data" }).click();
  await page.getByRole("button", { name: "Skip and go on to the questions" }).click();
}

/** Opens the controls of every question of the draft that stands closed. */
export async function editQuestions(page: Page) {
  const closed = page.getByTestId("draft").getByRole("button", { name: /^(Edit question|Popraw pytanie) / });
  await hydrated(closed.first());
  while (await closed.count()) await closed.first().click();
}

/** The invented websites, tools and answers as they were. */
export async function anew() {
  forget();
  await fetch(`${FAKE}/control`, { method: "POST", body: '{"reset":true}' });
  await fetch(`${FAKE}/openrouter/control`, { method: "POST", body: '{"reset":true}' });
}

const QUESTIONS = [["brand", "Co wiesz o firmie Serwis Kowalski?"], ["buying", "Kto w Krakowie naprawi ekspres i ile to kosztuje?"], ["informational", "Jak często odkamieniać ekspres?"]];

/** A site with approved questions, as the screens before this one leave it. `buying`: more questions of people who want to buy. */
export function approved(host: string, buying: string[] = []) {
  const [siteId, setId] = [crypto.randomUUID(), crypto.randomUUID()];
  sql(`
    insert into site (id, host, display_url, brand, country, language, time_zone, city, location_code, services, confirmed_at) values ('${siteId}', '${host}', 'https://${host}', 'Serwis Kowalski', 'PL', 'pl', 'Europe/Warsaw', 'Kraków', 9000002, '{naprawa}', now());
    insert into question_set (id, site_id, version) values ('${setId}', '${siteId}', 1);
    ${[...QUESTIONS, ...buying.map((text) => ["buying", text])].map(([basket, text], i) => `with t as (insert into topic (site_id, question, key, subject, source, source_text, scope) values ('${siteId}', '${text}', 'k${i}', 'other', 'profile', 'x', 'kept') returning id)
    insert into question (question_set_id, topic_id, position, text, basket, source, source_text) select '${setId}', id, ${i + 1}, '${text}', '${basket}', 'profile', 'x' from t;`).join("\n")}
    update question_set set approved_at = now(), approved_by = (select id from "user" limit 1) where id = '${setId}';`);
  return siteId;
}
/** The pages of an approved site that were chosen for reading. */
export const studied = (siteId: string, addresses: string[], platform = "other") =>
  sql(`update site set platform = '${platform}' where id = '${siteId}'; ${addresses.map((address) => `insert into page (site_id, address, kind, studied) values ('${siteId}', '${address}', '${address === "/" ? "home" : "offer"}', true);`).join(" ")}`);
/** The run looks at the provider's queue once a minute; a test does not wait that long. */
export async function ended(siteId: string, timeout = 240_000) {
  await expect.poll(() => sql(`update run set resume_at = now() where site_id = '${siteId}' and resume_at > now(); select status from run where site_id = '${siteId}' and kind <> 'drift' order by created_at desc limit 1`), { timeout, intervals: [2000] }).toMatch(/^(done|partial)$/);
}

/** A firm whose price in the data differs from its page, with one competitor that answers name and one that asks to be left alone. */
export function firm(host: string) {
  const siteId = approved(host);
  studied(siteId, ["/", "/oferta/projekt", "/oferta/nasadzenia"]);
  sql(`update site set business_type = 'local_service', services = '{Projekt ogrodu,Nasadzenia}' where id = '${siteId}';
    insert into firm (site_id, name, host, reason) values ('${siteId}', 'Zieleń', 'zielen.example', 'seen'), ('${siteId}', 'Trzeci', 'trzeci.example', 'seen');
    insert into fact (site_id, type, subject, value, source, reference, source_date) values ('${siteId}', 'price', 'Projekt ogrodu', '1 500 zł brutto', 'owner', 'rozmowa', '2026-12-01');`);
  return siteId;
}

/** A site after an audit zero that never ran: two answers of seven, a score and two tasks, all put in the database. No worker, tool or fake server takes part. A member approved its questions, so there has to be one. `buying`: more questions, `platforms`: the assistants it asks. */
export function createAuditedSite(host: string, { buying = [], platforms = ["chatgpt"] }: { buying?: string[]; platforms?: string[] } = {}) {
  const siteId = approved(host, buying);
  const asked = `array['${platforms.join("', '")}']`;
  const [runId, taskId, answerId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: 2, verdict: "partial", decided: [], missing: stage === 3 ? ["title"] : [], unread: [] }));
  const reasons = [{ code: "title", stage: 3, details: {}, evidence: "confirmed", tool: "read_website", measuredAt: new Date().toISOString(), rawResponseId: null }];
  sql(`
    insert into run (id, site_id, kind, status, question_set_id, started_at, finished_at) select '${runId}', '${siteId}', 'point_zero', 'done', id, now(), now() from question_set where site_id = '${siteId}';
    insert into run_platform (run_id, platform, state, country, language) select '${runId}', platform, 'ready', 'PL', 'pl' from unnest(${asked}) platform;
    insert into run_platform (run_id, platform, state, reason, language) select '${runId}', platform, 'not_asked', 'place_not_supported', 'pl' from unnest(array['gemini', 'claude', 'perplexity', 'google_overview', 'google_ai_mode', 'chatgpt_memory', 'gemini_memory', 'claude_memory']) platform where platform <> all (${asked});
    insert into answer (id, site_id, run_id, question_id, platform, origin, repetition, attempt, state, basis, text, language, answered_at)
      select case q.position when 1 then '${answerId}'::uuid else gen_random_uuid() end, '${siteId}', '${runId}', q.id, 'chatgpt', 'app', 1, 1, 'valid', 'searched', 'Polecam Serwis Kowalski.', 'pl', now() from question q join question_set s on s.id = q.question_set_id where s.site_id = '${siteId}' and q.position <= 2;
    insert into run_score (site_id, run_id, version, rules_version, score, bottleneck, stages, gate, inputs) values ('${siteId}', '${runId}', 1, 3, 61, 3, '${JSON.stringify(stages)}', '[]', '{"citedOn":0}');
    insert into task (id, site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id)
      select id, '${siteId}', 'title', place, 3, 'strong', 3, 's', 'us', 'content', 'F5', false, '${JSON.stringify(reasons)}', '${runId}' from (values ('${taskId}'::uuid, '/cennik'), (gen_random_uuid(), '/oferta')) as tasks (id, place);`);
  return { siteId, runId, taskId, answerId };
}

/** A model has read both answers of such a site: the one about the firm gives this many prices that the register speaks against, and the one to a buying question names a source. */
export const readAudited = ({ siteId, runId, answerId }: ReturnType<typeof createAuditedSite>, wrong: number) =>
  sql(`
    with reading as (insert into answer_reading (site_id, answer_id, run_id, model, canonical, prompt_version, made_with, treatment, recommended)
      select '${siteId}', id, '${runId}', 'example/reader', 'example/reader', 1, 'one', 'described', '[{"name":"Serwis Kowalski","quote":"Serwis Kowalski"}]' from answer where run_id = '${runId}' returning id, answer_id)
    insert into answer_statement (reading_id, position, type, price_of, quote, value, verdict)
      select id, i, 'price', 'firm', 'usługa numer ' || i || ' za ' || i + 100 || ' zł', i + 100 || ' zł', case i % 2 when 0 then 'stale' else 'invented' end from reading cross join generate_series(1, ${wrong}) i where answer_id = '${answerId}';
    insert into answer_source (answer_id, position, url, host, cited) select id, 1, 'https://poradnik.example/ekspresy', 'poradnik.example', true from answer where run_id = '${runId}' and id <> '${answerId}';`);

/** Audit zero of a site, started from its page by keyboard, up to its result. */
export async function auditZero(page: Page, siteId: string) {
  await page.goto(`/sites/${siteId}`);
  await page.getByRole("button", { name: "Start audit zero" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("It is measured once.");
  await dialog.getByRole("button", { name: "Start audit zero" }).press("Enter");
  await expect(toast(page, "Audit zero has started")).toBeVisible();
  await expect(page.getByTestId("next-step")).toContainText("Audit zero is under way");
  await expect(page.getByRole("button", { name: "Start audit zero" })).toBeHidden();
  await ended(siteId);
  return sql(`select id from run where site_id = '${siteId}' and kind = 'point_zero'`);
}

/** The job that plans the next measurement and opens the first round, up to five minutes early. */
export const watch = () => sql(`insert into pgboss.job (name) values ('watch')`);

/** As if so many days had passed for a site: every moment stored about it moves back, also where the app never changes a row. */
export const later = (siteId: string, days: number) =>
  sql(`
    set session_replication_role = replica;
    do $$ declare one record; begin
      for one in select c.table_name, string_agg(format('%1$I = %1$I - make_interval(days => ${days})', c.column_name), ', ') as moves from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type = 'timestamp with time zone' and exists (select from information_schema.columns o where o.table_schema = 'public' and o.table_name = c.table_name and o.column_name = 'site_id') group by c.table_name
      loop execute format('update %I set %s where site_id = %L', one.table_name, one.moves, '${siteId}'); end loop;
    end $$;
    update task_decision set at = at - make_interval(days => ${days}) where task_id in (select id from task where site_id = '${siteId}');
    update site set measure_since = measure_since - make_interval(days => ${days}) where id = '${siteId}';`);

/** The planned measurement of a site as if it were six in the morning of its day, up to its end. The app takes a plan by its time, to the millisecond. */
export async function repeated(siteId: string, timeout = 240_000) {
  const count = () => Number(sql(`select count(*) from run where site_id = '${siteId}' and kind = 'cycle'`));
  const before = count();
  sql(`insert into run_plan (site_id, kind, starts_at) values ('${siteId}', 'cycle', date_trunc('milliseconds', now())) on conflict (site_id, kind) do update set starts_at = excluded.starts_at`);
  await expect.poll(() => (watch(), count()), { timeout: 90_000, intervals: [3000] }).toBe(before + 1);
  await ended(siteId, timeout);
}

/** Takes the open task out by keyboard, with the reason of a person. */
export async function dismiss(page: Page, reason: string) {
  const button = page.getByTestId("task").getByRole("button", { name: "This is not for me" });
  await hydrated(button);
  await button.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Why").fill(reason);
  await dialog.getByRole("button", { name: "This is not for me" }).press("Enter");
  await expect(toast(page, "Task dismissed")).toBeVisible();
}
