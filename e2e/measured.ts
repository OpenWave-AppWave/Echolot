import { sql } from "./fixtures";
import { createAuditedSite, readAudited } from "./invented";

// A site after its measurements, put in the database for the pages that show them.

/** With the one every audited site has these are eight questions of people who want to buy. */
const BUYING = [
  "Gdzie w Krakowie oddać ekspres ciśnieniowy do przeglądu?",
  "Kto odkamieni ekspres automatyczny w Krakowie?",
  "Ile kosztuje wymiana uszczelek w ekspresie?",
  "Który serwis ekspresów w Krakowie daje gwarancję?",
  "Kto naprawi młynek do kawy w Krakowie?",
  "Gdzie naprawić ekspres kolbowy w jeden dzień?",
  "Jaki serwis odbierze ekspres z biura w Krakowie?",
];
const PLACES = ["przeglad", "odkamienianie", "wymiana-uszczelek", "naprawa-mlynka", "ekspresy-kolbowe", "ekspresy-automatyczne", "czyszczenie", "dojazd", "biura", "gwarancja", "wymiana-pompy", "wynajem"].map((name) => `/oferta/${name}`);

/** What to do: six matters about the whole website or the firm, and six more that each of twelve pages has. */
function tasksOf(siteId: string, runId: string) {
  const measuredAt = new Date().toISOString();
  const because = (stage: number, code: string, details: object) => [{ code, stage, details, evidence: "confirmed", tool: "read_website", measuredAt, rawResponseId: null }];
  const whole = [
    ["robots", 3, "strong", 3, "s", "developer", "technical", because(3, "robots_blocks_bot", { bots: ["GPTBot", "OAI-SearchBot"], rules: ["GPTBot: /", "OAI-SearchBot: /"] })],
    ["sitemap", 3, "medium", 2, "s", "developer", "technical", because(3, "sitemap_route_missing", { routes: PLACES.slice(0, 4) })],
    ["phrases", 2, "medium", 3, "l", "us", "content", because(2, "phrases_low", { ten: 2, read: 3 })],
    ["reviews", 2, "medium", 3, "l", "owner", "off_site", because(2, "reviews_below_median", { reviews: 12, median: 48 })],
    ["listing_fields", 2, "medium", 2, "s", "owner", "off_site", because(2, "listing_fields", { missing: ["hours", "description"] })],
    ["contact_agrees", 2, "medium", 3, "s", "owner", "off_site", because(2, "contact_differs", { fields: ["phone"] })],
  ].map(([matter, ...rest]) => [matter, "", ...rest]);
  const pages = PLACES.flatMap((place, i) => [
    ["title", place, 3, "medium", 2, "s", "us", "content", []],
    ["description", place, 3, "cheap", 1, "s", "us", "content", []],
    ["canonical", place, 3, "medium", 1, "s", "developer", "technical", []],
    ["card", place, 4, "medium", 2, "m", "us", "content", because(4, "card_low", { points: [`${place}: ${8 + i} / 24`] })],
    ["outline", place, 4, "cheap", 1, "s", "developer", "technical", []],
    ["offer_numbers", place, 5, "medium", 3, "m", "owner", "content", []],
  ]);
  return [...whole, ...pages]
    .map(([matter, place, stage, strength, impact, effort, owner, area, reasons]) => `insert into task (site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id) values ('${siteId}', '${matter}', '${place}', ${stage}, '${strength}', ${impact}, '${effort}', '${owner}', '${area}', 'F5', false, '${JSON.stringify(reasons)}', '${runId}');`)
    .join("\n");
}

/** Which answers of a measurement name the firm, recommend it, put it first and cite its website, by the place of the question and the repetition. */
type Way = { named: string; recommended: string; first: string; cites: string };
/** 29 of 47 name it, 21 recommend it and 9 put it first. */
const NOW: Way = { named: "r <= p % 4 or (p in (4, 8) and r = 1) or (p in (6, 10) and r = 3)", recommended: "r <= p % 4", first: "r = 1 and p in (2, 5, 6, 7, 9)", cites: "p % 3 = 0" };
/** The same in each repetition, so that every change since then is more than chance. */
const THEN: Way = { named: "p in (7, 9)", recommended: "p in (7, 9)", first: "p = 7", cites: "p % 4 = 1" };
export const NEVER: Way = { named: "false", recommended: "false", first: "false", cites: "false" };

/** The answers of two assistants to every question of a run, each read. Those that are there already stay. */
const answered = ({ siteId, runId, host }: { siteId: string; runId: string; host: string }, { named, recommended, first, cites }: Way, at = "now()") => `
    with asked as (
      select q.id, p, platform, r, case when basket <> 'buying' or (${first}) then 'first' when ${recommended} then 'second' when ${named} then 'named' else 'none' end as way
      from (select q.id, q.position as p, q.basket, platform, r from question q join run on run.question_set_id = q.question_set_id cross join unnest(array['chatgpt', 'gemini']) platform cross join generate_series(1, 3) r where run.id = '${runId}') q
      where basket <> 'informational' or r = 1),
    said as (insert into answer (site_id, run_id, question_id, platform, origin, repetition, attempt, state, basis, text, language, answered_at)
      select '${siteId}', '${runId}', id, platform, 'app', r, 1, 'valid', 'searched', 'W Krakowie polecam ' || case way when 'first' then 'Serwis Kowalski, a potem Serwis Nowak.' when 'second' then 'Serwis Nowak, a potem Serwis Kowalski.' when 'named' then 'Serwis Nowak. Działa tu też Serwis Kowalski.' else 'Serwis Nowak.' end, 'pl', ${at} from asked
      on conflict do nothing returning id, question_id, platform, repetition),
    readings as (insert into answer_reading (site_id, answer_id, run_id, model, canonical, prompt_version, made_with, treatment, recommended)
      select '${siteId}', said.id, '${runId}', 'example/reader', 'example/reader', 1, 'one', case way when 'none' then 'not_named' else 'described' end,
        (select jsonb_agg(jsonb_build_object('name', name, 'quote', name)) from unnest(case way when 'first' then array['Serwis Kowalski', 'Serwis Nowak'] when 'second' then array['Serwis Nowak', 'Serwis Kowalski'] else array['Serwis Nowak'] end) name)
      from said join asked on asked.id = said.question_id and asked.platform = said.platform and asked.r = said.repetition)
    insert into answer_source (answer_id, position, url, host, cited)
      select said.id, 1, 'https://' || source || '/ekspresy', source, true from said join asked on asked.id = said.question_id and asked.platform = said.platform and asked.r = said.repetition cross join lateral (select case when ${cites} then '${host}' else 'poradnik.example' end as source) s;`;

/** What a score is counted from: two are compared only when it is the same. */
const INPUTS = '{"citedOn":1,"businessType":null,"bing":false,"questionSet":1,"reader":"example/reader"}';

/**
 * A site after a measurement of two assistants: every answer read, robots.txt that shuts two bots out, three phrases followed
 * in Google, 80 tasks to do, nine done and one dismissed. A member has to be there. `wrong`: how many prices the answers give that the
 * register speaks against. `isRepeated`: point zero was a month before, with fewer recommendations, the same places in Google
 * and a better score.
 */
export function measured(host: string, { wrong = 2, isRepeated = false, way = NOW, more = [] }: { wrong?: number; isRepeated?: boolean; way?: Way; /** More questions of people who want to buy. */ more?: string[] } = {}) {
  const audited = createAuditedSite(host, { buying: [...BUYING, ...more], platforms: ["chatgpt", "gemini"] });
  const { siteId, runId } = audited;
  if (way === NOW) readAudited(audited, wrong);
  else sql(`set session_replication_role = replica; delete from answer where run_id = '${runId}'`);
  const [homeId, dismissedId, zeroId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const robots = JSON.stringify({ text: "User-agent: GPTBot\nUser-agent: OAI-SearchBot\nDisallow: /" });
  const today = "(now() at time zone 'Europe/Warsaw')::date";
  const before = "now() - interval '30 days'";
  sql(`
    ${answered({ siteId, runId, host }, way)}
    insert into page (id, site_id, address, kind, studied) values ('${homeId}', '${siteId}', '/', 'home', true);
    insert into site_probe (site_id, run_id, page_id, kind, address, status_code, facts, at) values ('${siteId}', '${runId}', '${homeId}', 'page', '/', 200, '{}', now()), ('${siteId}', '${runId}', null, 'file', '/robots.txt', 200, '${robots}', now());
    update run_score set score = 60, rules_version = 4, inputs = '${INPUTS}', stages = jsonb_set(jsonb_set(jsonb_set(stages, '{0,points}', '3'), '{0,verdict}', '"works"'), '{2}', '{"stage":3,"points":1,"verdict":"gap","decided":[],"missing":["robots_blocks_bot"],"unread":[]}') where run_id = '${runId}';
    with p as (insert into phrase (site_id, text, country, language, origin, service) select '${siteId}', text, 'PL', 'pl', 'idea', 'naprawa' from unnest(array['naprawa ekspresu kraków', 'serwis ekspresów', 'przegląd ekspresu']) text returning id, text),
      f as (insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by, added_at) select id, '${siteId}', 'offer', 'Kraków', 9000002, true, false, (select id from "user" limit 1), now() - interval '60 days' from p returning id, phrase_id)
    insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, depth)
      select f.id, '${siteId}', 'google', ${today} - d, case left(p.text, 1) when 'n' then 4 when 's' then 8 else 14 end, 'https://${host}/oferta', '{}', 20 from f join p on p.id = f.phrase_id cross join generate_series(0, ${isRepeated ? 40 : 20}) d;
    ${tasksOf(siteId, runId)}
    insert into task (id, site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, state) values ('${dismissedId}', '${siteId}', 'title', '/kontakt', 3, 'medium', 2, 's', 'us', 'content', 'F5', false, '[]', '${runId}', 'dismissed');
    insert into task (site_id, matter, place, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, state, done_how, done_at) select '${siteId}', 'title', '/blog/' || i, 3, 'medium', 2, 's', 'us', 'content', 'F5', false, '[]', '${runId}', 'done', 'person', now() - interval '3 days' from generate_series(1, 9) i;
    insert into task_decision (task_id, kind, reason, by) values ('${dismissedId}', 'dismissed', 'Podstrona znika w styczniu', (select id from "user" limit 1));`);
  if (isRepeated)
    sql(`
      update run set kind = 'cycle' where id = '${runId}';
      insert into run (id, site_id, kind, status, question_set_id, created_at, started_at, finished_at) select '${zeroId}', site_id, 'point_zero', 'done', question_set_id, ${before}, ${before}, ${before} from run where id = '${runId}';
      insert into run_platform (run_id, platform, state, country, language) select '${zeroId}', platform, state, country, language from run_platform where run_id = '${runId}' and state = 'ready';
      ${answered({ siteId, runId: zeroId, host }, THEN, before)}
      insert into run_score (site_id, run_id, version, rules_version, score, bottleneck, stages, gate, inputs) select site_id, '${zeroId}', 1, 4, 73, null, jsonb_set(jsonb_set(stages, '{2,points}', '3'), '{2,verdict}', '"works"'), '[]', inputs from run_score where run_id = '${runId}';
      insert into site_change (site_id, at, field, before, after, planned) values ('${siteId}', now() - interval '9 days', 'title', 'Serwis', 'Serwis ekspresów', false);`);
  return audited;
}

const DAY = "(now() at time zone 'Europe/Warsaw')::date";

/**
 * The same site with something to read on every page: Google, Bing and the bots of the logs, questions held against the pages,
 * facts that contradict each other, changes of the last weeks, a round, alerts, and what the measurements cost. A member has to be there.
 */
export function furnished(host: string, more?: string[]) {
  const audited = measured(host, { wrong: 5, isRepeated: true, more });
  const { siteId, runId } = audited;
  const member = '(select id from "user" limit 1)';
  const [recognitionId, zeroId] = [crypto.randomUUID(), sql(`select id from run where site_id = '${siteId}' and kind = 'point_zero'`)];
  const pageOf = (address: string) => `(select id from page where site_id = '${siteId}' and address = '${address}')`;
  const steps = (id: string, asked: number, read: number) => `
    with s as (insert into run_step (run_id, position, key, platform, provider, status, done, total, started_at, finished_at) values ('${id}', 0, 'ask_chatgpt', 'ChatGPT', 'dataforseo', 'done', 50, 50, now(), now()) returning id)
      insert into provider_call (site_id, run_step_id, unit, endpoint, mode, shared, state, cost, read_at, settled_at) select '${siteId}', id, '1', 'chat_gpt/llm_scraper/live', 'live', false, 'done', ${asked}, now(), now() from s;
    with s as (insert into run_step (run_id, position, key, provider, status, done, total, started_at, finished_at) values ('${id}', 1, 'read_answers', 'openrouter', 'done', 50, 50, now(), now()) returning id)
      insert into model_call (site_id, run_step_id, unit, job, prompt_version, model_asked, model_returned, state, tokens_in, tokens_out, tokens_cached, cost, settled_at) select '${siteId}', id, '1', 'read_answer', 2, 'example/reader', 'example/reader', 'done', 412000, 91000, 120000, ${read}, now() from s;`;
  sql(`
    insert into page (site_id, address, kind, studied) select '${siteId}', address, kind, true from (values ('/cennik', 'pricing'), ('/oferta', 'offer'), ('/kontakt', 'other'), ('/blog/1', 'other'), ('/blog/2', 'other'), ('/blog/3', 'other')) p (address, kind);
    insert into google_source (site_id, kind, property, data_property, time_zone, data_until, confirmed_at, confirmed_by, sync) select '${siteId}', kind, 'properties/111', 'properties/111', 'Europe/Warsaw', current_date - 1, now(), ${member}, '{"history":true,"keyEvents":["generate_lead"]}' from (values ('gsc'), ('ga4')) as s (kind);
    insert into site_source (site_id, kind, state) values ('${siteId}', 'gsc', 'connected'), ('${siteId}', 'ga4', 'connected'), ('${siteId}', 'bing', 'needs_attention'), ('${siteId}', 'logs', 'connected') on conflict (site_id, kind) do update set state = excluded.state;
    update site_source set last_error_code = 'bing_key_refused' where site_id = '${siteId}' and kind = 'bing';
    insert into search_row (site_id, day, scope, grain, keys, clicks, impressions, position) select '${siteId}', current_date - n, 'all', 'total', '[]', 4 + n % 5, 90 + n % 7 * 9, 6 from generate_series(1, 60) n;
    insert into search_row (site_id, day, scope, grain, keys, clicks, impressions, position) select '${siteId}', current_date - n, 'all', 'query', jsonb_build_array(q), 1 + i % 3, 12 * i, 3 + i from generate_series(1, 60) n, (values (1, 'przegląd ekspresu'), (2, 'serwis ekspresów'), (3, 'naprawa ekspresu kraków'), (4, 'ile kosztuje odkamienianie ekspresu')) v (i, q);
    insert into search_row (site_id, day, scope, grain, keys, clicks, impressions, position) select '${siteId}', current_date - n, 'all', 'page', jsonb_build_array('https://${host}' || p), 2, 40, 6 from generate_series(1, 60) n, unnest(array['/', '/cennik', '/oferta']) p;
    insert into analytics_row (site_id, day, report, sessions) select '${siteId}', current_date - n, 'all', 38 + n % 9 from generate_series(1, 60) n;
    insert into analytics_row (site_id, day, report, source, page, sessions) select '${siteId}', current_date - n, 'ai', s, p, 1 + n % 3 from generate_series(1, 60) n, (values ('chatgpt.com', '/cennik'), ('perplexity.ai', '/oferta')) v (s, p) where n % 4 <> 0 or s = 'chatgpt.com';
    insert into page_inspection (site_id, page_id, day, verdict) select '${siteId}', id, current_date - 1, case address when '/kontakt' then 'NEUTRAL' else 'PASS' end from page where site_id = '${siteId}' and address <> '/blog/3';
    insert into enquiry_count (site_id, month, count, by) values ('${siteId}', date_trunc('month', now())::date, 3, ${member});
    insert into bing_source (site_id, site_url, sealed_key, confirmed_at) values ('${siteId}', 'https://${host}/', 'sealed', now() - interval '90 days');
    insert into bing_row (site_id, grain, day, key, clicks, impressions) select '${siteId}', g, current_date - 7 * w - 1, k, 3 + w % 2, 30 + 3 * w from generate_series(1, 9) w, (values ('query', 'serwis ekspresów'), ('query', 'cennik serwisu ekspresów'), ('page', 'https://${host}/cennik')) v (g, k);
    insert into bing_crawl (site_id, day, crawled, errors, known) select '${siteId}', current_date - n, 5 + n % 4, 0, 40 from generate_series(1, 28) n;
    insert into log_source (site_id, kind, token_hash, heartbeat_at, line_at, written_at) values ('${siteId}', 'server', '${crypto.randomUUID()}', now(), now(), now());
    insert into log_day (site_id, day, received_at) select '${siteId}', ${DAY} - n, now() from generate_series(0, 27) n;
    insert into log_alive (site_id, hour) select '${siteId}', date_trunc('hour', now()) - h * interval '1 hour' from generate_series(0, 671) h;
    insert into bot_hit (site_id, hash, at, bot, kind, method, path, status, user_agent, source, verdict) select '${siteId}', md5(n || bot || i), now() - n * interval '1 day' - i * interval '1 hour', bot, 'page', 'GET', case i % 3 when 0 then '/' when 1 then '/cennik' else '/oferta' end, case when i = 5 then 404 else 200 end, bot || '/1.0', 'server', 'verified' from generate_series(0, 27) n, unnest(array['ChatGPT-User', 'OAI-SearchBot', 'GPTBot', 'PerplexityBot']) bot, generate_series(1, 5) i where i <= 2 + n % 4;

    update topic set subject = case when question like 'Ile%' or question like '%ile%' then 'price' when question like 'Kto%' then 'problems' when question like 'Który%' or question like 'Jaki%' then 'comparisons' else 'other' end where site_id = '${siteId}';
    insert into topic_answer (run_id, topic_id, state, page_id, quote, missing, model, prompt_version)
      select '${runId}', id, state, case when state <> 'no' then ${pageOf("/cennik")} end, case when state <> 'no' then 'Przegląd od 240 zł.' end, case when state <> 'yes' then 'no_fact' end, 'example/reader', 1
      from (select id, case n % 5 when 0 then 'no' when 1 then 'yes' when 2 then 'yes' when 3 then 'partly' else 'yes' end as state, n from (select id, row_number() over (order by key) n from topic where site_id = '${siteId}') q) t where n < 10;
    insert into topic (site_id, question, key, subject, source, source_text) select '${siteId}', q, 'b' || i, 'price', 'people_also_ask', q from (values (1, 'Ile kosztuje odkamienianie ekspresu?'), (2, 'Czy opłaca się naprawiać stary ekspres?'), (3, 'Jak długo trwa przegląd ekspresu?')) v (i, q);

    update position_reading r set rank = case when p.text like 's%' then 3 else 12 end from followed_phrase f join phrase p on p.id = f.phrase_id where f.id = r.followed_id and r.site_id = '${siteId}' and r.day > ${DAY} - 14 and (p.text like 's%' or p.text like 'n%');
    with p as (insert into phrase (site_id, text, country, language, origin, service) select '${siteId}', text, 'PL', 'pl', 'idea', 'naprawa' from unnest(array['odkamienianie ekspresu', 'wymiana uszczelek ekspres', 'ekspres kolbowy serwis']) text returning id)
      insert into followed_phrase (phrase_id, site_id, purpose, city, location_code, core, on_maps, added_by, added_at) select id, '${siteId}', 'offer', 'Kraków', 9000002, true, false, ${member}, now() - interval '60 days' from p;
    update followed_phrase set on_maps = true where site_id = '${siteId}';
    insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, depth) select f.id, '${siteId}', 'google', ${DAY} - d, case when p.text like 'o%' and d < 14 then 2 else 7 end, 'https://${host}/oferta', '{}', 20 from followed_phrase f join phrase p on p.id = f.phrase_id cross join generate_series(0, 40) d where f.site_id = '${siteId}' and left(p.text, 1) in ('o', 'w', 'e');
    insert into position_reading (followed_id, site_id, surface, day, rank, url, other_urls, depth) select f.id, '${siteId}', 'maps', ${DAY} - d, case when p.text like 's%' and d < 14 then 2 when p.text like 'n%' and d < 14 then 9 when left(p.text, 1) in ('n', 'o') then 3 else 6 end, 'https://www.google.com/maps?cid=1000000000000000001', '{}', 40 from followed_phrase f join phrase p on p.id = f.phrase_id cross join generate_series(0, 40) d where f.site_id = '${siteId}';

    insert into run (id, site_id, kind, status, created_at, started_at, finished_at) values ('${recognitionId}', '${siteId}', 'recognition', 'done', now() - interval '31 days', now() - interval '31 days', now() - interval '31 days');
    insert into run_step (run_id, position, key, status, done, total) values ('${recognitionId}', 0, 'build_register', 'done', 1, 1);
    insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at) select '${siteId}', 'price', 'Usługa ' || i, i || '0 zł', 'owner', 'cennik', '2026-12-01', case when i % 4 > 0 then now() end from generate_series(1, 14) i;
    with f as (insert into fact (site_id, type, subject, value, source, quote, page_id) select '${siteId}', 'price', s, v, 'site', s || ' ' || v, page.id from (values ('Przegląd ekspresu', '240 zł', '/cennik'), ('Przegląd ekspresu', '180 zł', '/oferta'), ('Wymiana uszczelek', '90 zł', '/cennik'), ('Wymiana uszczelek', '120 zł', '/oferta')) x (s, v, address) join page on page.site_id = '${siteId}' and page.address = x.address returning id, subject, value, page_id)
      insert into finding (site_id, run_id, stage, strength, receiver, code, details, evidence, tool, measured_at, parameters, raw_response_id)
        select '${siteId}', '${recognitionId}', 4, 'strong', 'task', 'price_differs', jsonb_build_object('subject', subject, 'sides', jsonb_agg(jsonb_build_object('factId', f.id, 'value', value, 'address', page.address, 'read', true) order by page.address)), 'confirmed', 'page_text', now(), '{}', gen_random_uuid() from f join page on page.id = f.page_id group by subject;
    with r as (select r.id from answer_reading r join answer a on a.id = r.answer_id where a.run_id = '${runId}' order by a.id limit 6)
      insert into answer_statement (reading_id, position, type, price_of, quote, value, verdict, unchecked)
        select id, 100 + i, case i when 3 then 'phone' else 'price' end, case i when 3 then null else 'firm' end, q, v, d, u from r, (values (1, 'przegląd za 240 zł', '240 zł', 'correct', null), (2, 'uszczelki od 90 zł', '90 zł', 'correct', null), (3, 'telefon 600 100 200', '600 100 200', 'correct', null), (4, 'dojazd za 40 zł', '40 zł', 'incomplete', null)) v (i, q, v, d, u);

    insert into answer_source (answer_id, position, url, host, cited)
      select a.id, 1 + i, 'https://' || h || '/', h, true from (select id, row_number() over (order by id) n from answer where run_id = '${runId}') a, (values (1, 'katalog.example', 2), (2, 'opinie.example', 3), (3, 'forum-kawy.example', 5), (4, 'serwis-nowak.example', 4), (5, 'miasto.example', 9)) v (i, h, every) where a.n % every = 0;

    insert into run (site_id, kind, status, created_at) select '${siteId}', 'drift', 'done', now() - d * interval '1 day' from generate_series(1, 26) d where d not in (5, 6);
    insert into site_change (site_id, page_id, at, field, before, after, planned) select '${siteId}', id, now() - interval '2 days', 'title', 'Serwis', 'Serwis ekspresów w Krakowie', false from page where site_id = '${siteId}' and address like '/blog/%';
    insert into site_change (site_id, page_id, at, field, before, after, planned) values ('${siteId}', ${pageOf("/cennik")}, now() - interval '4 days', 'price', '200 pln', '240 pln', false), ('${siteId}', ${pageOf("/oferta")}, now() - interval '12 days', 'jsonld', 'Service', 'Service, Offer', true);
    insert into site_outage (site_id, agent, since, confirmed_at, until, status) values ('${siteId}', 'browser', now() - interval '9 days', now() - interval '215 hours', now() - interval '214 hours', 503);
    update site set measure_since = now() - interval '30 days', probed_at = now(), probe_ms = 420, business_type = 'local_service' where id = '${siteId}';
    insert into run_plan (site_id, kind, starts_at) values ('${siteId}', 'cycle', now() + interval '14 days'), ('${siteId}', 'drift', now() + interval '9 hours'), ('${siteId}', 'bing', now() + interval '1 day') on conflict (site_id, kind) do update set starts_at = excluded.starts_at;

    update task set matter = 'canonical', done_at = now() - interval '20 days', created_at = now() - interval '29 days' where site_id = '${siteId}' and place in ('/blog/1', '/blog/2', '/blog/3');
    insert into task_decision (task_id, kind, by, at) select id, 'done', ${member}, done_at from task where site_id = '${siteId}' and state = 'done';
    insert into round (site_id, number, task_ids, opened_at) select '${siteId}', 1, array_agg(id), now() - interval '29 days' from task where site_id = '${siteId}' and place in ('/blog/1', '/blog/2', '/blog/3') and state = 'done';
    ${steps(zeroId, 3.1, 1.02)} ${steps(runId, 2.9, 0.94)}`);
  return audited;
}

/**
 * The same site in the size of a real one: over 309 answers in each of two measurements, each as long as an assistant writes
 * and with nine sources and four statements, 308 facts and 400 questions in the bank. A member has to be there.
 */
export function realSized(host: string) {
  const audited = furnished(host, Array.from({ length: 43 }, (_, i) => `Kto w Krakowie naprawi ekspres model ${i + 1}?`));
  const { siteId } = audited;
  sql(`
    set session_replication_role = replica;
    update answer set text = text || repeat(E'\n\nSerwis sprawdza pompę, uszczelki i młynek, a potem podaje termin oraz cenę przeglądu.', 28) where site_id = '${siteId}';
    set session_replication_role = origin;
    insert into answer_source (answer_id, position, url, host, cited) select a.id, 100 + i, 'https://zrodlo-' || (a.n * i) % 60 || '.example/ekspresy/' || i, 'zrodlo-' || (a.n * i) % 60 || '.example', i % 3 > 0 from (select id, row_number() over (order by id) n from answer where site_id = '${siteId}') a, generate_series(1, 8) i;
    insert into answer_statement (reading_id, position, type, price_of, quote, value, verdict) select r.id, 200 + i, 'price', 'firm', 'usługa ' || i || ' za ' || i || '0 zł', i || '0 zł', 'correct' from answer_reading r, generate_series(1, 4) i where r.site_id = '${siteId}';
    insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at) select '${siteId}', 'price', 'Część ' || i, i || ' zł', 'owner', 'cennik', '2026-12-01', case when i % 5 > 0 then now() end from generate_series(1, 308 - (select count(*)::int from fact where site_id = '${siteId}' and until is null)) i;
    insert into topic (site_id, question, key, subject, source, source_text) select '${siteId}', 'Ile kosztuje część numer ' || i || ' do ekspresu?', 'r' || i, 'price', 'people_also_ask', 'część ' || i from generate_series(1, 340) i;
    analyze;`);
  return audited;
}
