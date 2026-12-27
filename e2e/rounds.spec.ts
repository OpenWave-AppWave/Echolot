import type { Page } from "@playwright/test";
import { createMember, expect, isShort, newUserPage, primaries, signIn, sql, test, toast, unfoldAll, wcagViolations } from "./fixtures";
import { anew, approved, auditZero, connected, dismiss, firm, forget, later, repeated, studied, watch } from "./invented";

const HOST = "ogrody.example";

test.beforeEach(anew);
test.afterAll(forget);

const focused = (page: Page) => page.evaluate(() => document.activeElement?.id);

test("@screen:round [E.1] [E.6] [E.7] three tasks, a day until which nothing is to be done, the planned measurement, a verdict and round 2, by keyboard", async ({ page }) => {
  test.setTimeout(900_000);
  await connected(page);
  const siteId = firm(HOST);
  await auditZero(page, siteId);
  sql(`update site set measure_since = now() where id = '${siteId}'`);
  await expect.poll(() => (watch(), sql(`select cardinality(task_ids) from round where site_id = '${siteId}'`)), { timeout: 60_000, intervals: [3000] }).toBe("3");
  const taken = sql(`select unnest(task_ids) from round where site_id = '${siteId}'`).split("\n");

  // Each page names the next one of the same three.
  const step = page.getByTestId("next-step");
  for (const [i, id] of taken.entries()) {
    await page.goto(`/sites/${siteId}`);
    await expect(step.getByRole("link", { name: `Go to task ${i + 1}` })).toBeVisible();
    // Only one that was carried out is done: the second was dismissed.
    await expect(page.getByTestId("round-line").filter({ visible: true })).toHaveText(`Round 1: ${Math.min(i, 1)} of 3 done`);
    await expect(page.getByRole("link", { name: /^Tasks/ }).first()).toHaveAccessibleName(`Tasks ${3 - i} ${i === 2 ? "task" : "tasks"} for now`);
    expect(await primaries(page)).toEqual([`Go to task ${i + 1}`]);
    await step.getByRole("link", { name: `Go to task ${i + 1}` }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/tasks/${id}$`));
    await expect(page.getByTestId("moves")).toBeAttached();
    if (i) await dismiss(page, "Not this month");
    // What the website of the fixture cannot show is taken on the word of a person.
    else {
      sql(`with done as (update task set state = 'done', done_how = 'person', done_at = now() where id = '${id}' returning id) insert into task_decision (task_id, kind, by) select id, 'done', (select id from "user" order by created_at desc limit 1) from done`);
      await page.reload();
      await expect(page.getByTestId("task-state")).toContainText("Done");
    }
  }

  await page.goto(`/sites/${siteId}`);
  await expect(step.getByRole("heading").filter({ visible: true })).toHaveText(/^Nothing to do until \w+ \d+$/);
  expect(await primaries(page)).toEqual([]);
  await step.getByRole("link", { name: "See what we check" }).press("Enter");
  await expect(page.getByTestId("round-waiting")).toBeVisible();
  await expect(page.getByTestId("round-road")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Round 1");
  await expect(page.getByTestId("conclusion")).toHaveText(/^Nothing to do until/);
  // The day is that of the planned measurement.
  await expect.poll(() => (watch(), sql(`select (starts_at at time zone 'Europe/Warsaw')::date - (now() at time zone 'Europe/Warsaw')::date from run_plan where site_id = '${siteId}' and kind = 'cycle'`)), { timeout: 60_000, intervals: [3000] }).toBe("14");

  // A bot of an assistant came back to every page, and two weeks passed.
  sql(`insert into bot_hit (site_id, hash, at, bot, kind, method, path, status, user_agent, source, verdict) select '${siteId}', address, now() + interval '1 day', 'OAI-SearchBot', 'page', 'GET', address, 200, 'x', 'server', 'verified' from page where site_id = '${siteId}'`);
  later(siteId, 15);
  await repeated(siteId);

  await page.goto(`/sites/${siteId}`);
  await expect(step).toBeVisible();
  expect(await primaries(page)).toEqual(["See the result of the round"]);
  await step.getByRole("link", { name: "See the result of the round" }).press("Enter");
  await expect(page.getByTestId("round-judged")).toBeVisible();
  const verdicts = page.getByRole("table", { name: "What was changed and what came of it" });
  await expect(verdicts.getByRole("rowheader")).toHaveCount(3);
  await expect(verdicts).toContainText(/Helped|No change|Worse|Cannot be judged/);
  await expect(verdicts.getByText("Not judged", { exact: true })).toHaveCount(2);
  await expect(page.getByTestId("round-chart")).toBeVisible();
  expect(await primaries(page)).toEqual(["Start round 2"]);
  // The measurement that judged it has a report of its own.
  await page.getByRole("link", { name: "Report of a measurement" }).press("Enter");
  await expect(page.getByTestId("report")).toBeVisible();
  await page.goBack();

  await page.getByRole("button", { name: "Start round 2" }).press("Enter");
  await expect(toast(page, "Round 2 has started")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Round 2");
  await expect(page.getByTestId("round-doing").getByTestId("conclusion")).toHaveText(/^0 of \d done\.$/);
  expect(await focused(page)).toBe("round");
  await page.goto(`/sites/${siteId}`);
  await expect(page.getByTestId("round-line").filter({ visible: true })).toHaveText(/^Round 2: 0 of \d done$/);
  await page.goto(`/sites/${siteId}/round?n=1`);
  await expect(page.getByTestId("round-judged")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Start round/ })).toHaveCount(0);
});

const BUYING = ["Kto odkamieni ekspres w Krakowie?", "Ile kosztuje wymiana uszczelek w ekspresie?", "Gdzie oddać ekspres do przeglądu w Krakowie?", "Kto naprawi młynek do kawy w Krakowie?", "Jaki serwis odbierze ekspres z biura?"];
type State = "doing" | "waiting" | "off" | "early" | "judged";

/**
 * A round in one of its states, put in the database. Point zero names the firm in 7 of 18 buying answers of each of two
 * assistants, the repeated measurement in 12 of 18, while fewer answers cite the website.
 */
function rounded(host: string, state: State) {
  const siteId = approved(host, BUYING);
  studied(siteId, ["/", "/oferta", "/cennik", "/kontakt"]);
  const [zero, cycle] = [crypto.randomUUID(), crypto.randomUUID()];
  const tasks = Array.from({ length: 6 }, () => crypto.randomUUID());
  /** How many days ago: point zero, the last task done, the repeated measurement. */
  const [first, done, second] = { doing: [10, 2, 0], waiting: [20, 5, 0], off: [20, 5, 0], early: [32, 18, 3], judged: [40, 24, 9] }[state];
  const ago = (days: number) => `now() - interval '${days} days'`;
  const stages = (points: number[], missing: Record<number, string[]>) => JSON.stringify(points.map((points, i) => ({ stage: i + 1, points, verdict: points === 3 ? "works" : "partial", decided: [], missing: missing[i + 1] ?? [], unread: [] })));
  /** `ours`: which answers recommend the firm, `cites`: which of those rest on its website. */
  const measured = (id: string, kind: string, days: number, score: number, profile: string, ours: string, cites: string) => `
    insert into run (id, site_id, kind, status, question_set_id, created_at, started_at, finished_at) select '${id}', '${siteId}', '${kind}', 'done', id, ${ago(days)}, ${ago(days)}, ${ago(days)} + interval '1 hour' from question_set where site_id = '${siteId}';
    insert into run_platform (run_id, platform, state, country, language, model) select '${id}', platform, 'ready', 'PL', 'pl', 'example/' || platform || '-1' from unnest(array['chatgpt', 'gemini']) platform;
    with asked as (select q.id, q.basket, q.position, platform, r from question q join question_set s on s.id = q.question_set_id cross join unnest(array['chatgpt', 'gemini']) platform cross join generate_series(1, 3) r where s.site_id = '${siteId}' and (q.basket = 'buying' or r = 1 or (q.basket = 'brand' and '${kind}' = 'point_zero'))),
      told as (select *, basket = 'brand' or (basket = 'buying' and (${ours})) as is_ours from asked),
      said as (insert into answer (site_id, run_id, question_id, platform, origin, repetition, attempt, state, basis, text, country, city, language, answered_at)
        select '${siteId}', '${id}', id, platform, 'app', r, 1, 'valid', 'searched', 'W Krakowie polecam ' || case when is_ours then 'Serwis Kowalski' else 'Serwis Nowak' end || '.', 'PL', 'Kraków', 'pl', ${ago(days)} from told returning id, question_id, platform, repetition),
      readings as (insert into answer_reading (site_id, answer_id, run_id, model, canonical, prompt_version, made_with, treatment, recommended, read_at)
        select '${siteId}', s.id, '${id}', 'example/reader', 'example/reader', 1, 'one', case when is_ours then 'described' else 'not_named' end, jsonb_build_array(jsonb_build_object('name', name, 'quote', name)), ${ago(days)} from said s join told on told.id = s.question_id and told.platform = s.platform and told.r = s.repetition cross join lateral (select case when is_ours then 'Serwis Kowalski' else 'Serwis Nowak' end as name) n)
    insert into answer_source (answer_id, position, url, host, cited)
      select s.id, 1, 'https://' || source || '/cennik', source, true from said s join told on told.id = s.question_id and told.platform = s.platform and told.r = s.repetition cross join lateral (select case when is_ours and basket = 'buying' and (${cites}) then '${host}' else 'poradnik.example' end as source) o;
    insert into run_score (site_id, run_id, version, rules_version, score, bottleneck, stages, gate, inputs) values ('${siteId}', '${id}', 1, 4, ${score}, 3, '${profile}', '[]', '{"citedOn":1,"businessType":null,"bing":false,"questionSet":1,"reader":"example/reader"}');`;
  const because = (code: string, stage: number, details: object = {}) => JSON.stringify([{ code, stage, details, evidence: "confirmed", tool: "read_website", measuredAt: new Date().toISOString(), rawResponseId: null }]);
  const QUESTION = BUYING[1];
  const topicId = sql(`update topic set subject = 'price', service = 'naprawa' where site_id = '${siteId}' and question = '${QUESTION}' returning id`);
  const rows = [
    ["offer_elements", "/cennik", 5, "content", because("page_elements", 5, { elements: ["price"] })],
    ["canonical", "/oferta", 3, "technical", because("canonical", 3)],
    ["title", "/kontakt", 3, "content", because("title", 3)],
    ["answer_question", topicId, 5, "content", because("question_unanswered", 5, { question: QUESTION, state: "no", missing: "no_fact", demand: 320, vacant: { hits: 2, of: 6 } })],
    ["description", "/oferta", 3, "content", because("description", 3)],
    ["robots", "", 3, "technical", because("robots_blocks_bot", 3, { bots: ["GPTBot"], rules: ["GPTBot: /"] })],
  ] as const;
  const isLate = state === "early" || state === "judged";
  const closed = state === "doing" ? 1 : 3;
  sql(`
    ${measured(zero, "point_zero", first, 58, stages([3, 2, 1, 2, 2], { 3: ["robots_blocks_bot"] }), "position in (4, 6) or (position = 2 and r = 1)", "true")}
    ${isLate ? measured(cycle, "cycle", second, 64, stages([2, 2, 3, 2, 2], { 1: ["google_missing"] }), "position in (4, 5, 6, 7)", "position = 5") : ""}
    insert into fact (site_id, type, subject, value, source, reference, source_date, confirmed_at) values ('${siteId}', 'price', 'naprawa', '240 zł', 'owner', 'cennik', '2026-12-01', now());
    insert into task (id, site_id, matter, place, topic_id, stage, strength, impact, effort, owner, area, phase, is_guess, reasons, last_run_id, created_at) values
      ${rows.map(([matter, place, stage, area, reasons], i) => `('${tasks[i]}', '${siteId}', '${matter}', '${place}', ${matter === "answer_question" ? `'${topicId}'` : "null"}, ${stage}, 'strong', 3, 's', 'us', '${area}', 'F5', false, '${reasons}', '${isLate ? cycle : zero}', ${ago(first)})`).join(", ")};
    insert into round (site_id, number, task_ids, opened_at) values ('${siteId}', 1, array['${tasks.slice(0, 3).join("', '")}']::uuid[], ${ago(first - 1)});
    ${tasks.slice(0, closed).map((id, i) => `update task set state = '${i < 2 ? "done" : "dismissed"}'${i < 2 ? `, done_how = 'person', done_at = ${ago(done)}` : ""} where id = '${id}'; insert into task_decision (task_id, kind, reason, by, at) values ('${id}', '${i < 2 ? "done" : "dismissed"}', ${i < 2 ? "null" : "'Podstrona znika w styczniu'"}, (select id from "user" limit 1), ${ago(done)});`).join("\n")}
    update site set measure_since = ${state === "off" ? "null" : ago(first)}, probed_at = now() where id = '${siteId}';
    insert into site_source (site_id, kind, state) values ('${siteId}', 'logs', 'connected') on conflict (site_id, kind) do update set state = 'connected';
    ${state === "early" ? "" : `insert into bot_hit (site_id, hash, at, bot, kind, method, path, status, user_agent, source, verdict) values ('${siteId}', 'a', ${ago(done - 1)}, 'OAI-SearchBot', 'page', 'GET', '/oferta', 200, 'x', 'server', 'verified');`}
    insert into site_change (site_id, page_id, at, field, before, after, planned, marked_at) select '${siteId}', id, ${ago(done)}, 'title', 'Cennik', 'Cennik naprawy ekspresów', true, now() from page where site_id = '${siteId}' and address = '/cennik';
    insert into run_plan (site_id, kind, starts_at) values ('${siteId}', 'drift', now() + interval '9 hours') on conflict (site_id, kind) do update set starts_at = excluded.starts_at;`);
  return { siteId, question: tasks[3], cycle };
}

for (const [locale, colorScheme] of [["en-GB", "light"], ["en-GB", "dark"], ["pl-PL", "light"], ["pl-PL", "dark"]] as const)
  test(`@screen:round every state of a round passes axe, keeps to its words and never scrolls sideways: ${locale}, ${colorScheme}`, async ({ browser }) => {
    test.setTimeout(420_000);
    const member = createMember("rounds", "member");
    const [doing, waiting, off, early, judged] = (["doing", "waiting", "off", "early", "judged"] as const).map((state, i) => rounded(["wzor.example", "studio.example", "wpis.example", "brama.example", "kowalski.example"][i], state));
    const page = await newUserPage(browser, { locale, colorScheme, reducedMotion: "reduce" });
    await signIn(page, member);
    const round = { words: 600, height: 1800 };
    const overview = { words: 250, height: 1500 };
    for (const [state, path, shown, most, buttons] of [
      ["doing", `/sites/${doing.siteId}/round`, "round-doing", round, 1],
      ["waiting", `/sites/${waiting.siteId}/round`, "watch", round, 0],
      ["off", `/sites/${off.siteId}/round`, "watch", round, 1],
      ["early", `/sites/${early.siteId}/round`, "watch", round, 0],
      ["judged", `/sites/${judged.siteId}/round`, "round-chart", round, 1],
      ["overview-doing", `/sites/${doing.siteId}`, "round-line", overview, 1],
      ["overview-waiting", `/sites/${waiting.siteId}`, "do-now", overview, 0],
      ["overview-judged", `/sites/${judged.siteId}`, "do-now", overview, 1],
      ["tasks", `/sites/${doing.siteId}/tasks`, "tasks-now", round, null],
      ["question", `/sites/${doing.siteId}/tasks/${doing.question}`, "task", { words: 350, height: 1600 }, 1],
      ["report", `/sites/${judged.siteId}/runs/${judged.cycle}`, "report", null, 0],
      ["cost", `/sites/${judged.siteId}/cost`, "next-measurement", null, null],
    ] as const)
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        // What is streamed in stands hidden in the page first.
        await expect(page.getByTestId(shown).filter({ visible: true })).toHaveCount(1);
        const at = `${state} at ${width} px, ${locale}, ${colorScheme}`;
        if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/round-${state}-${width}-${locale}-${colorScheme}.png`, fullPage: true });
        if (buttons === null) expect((await primaries(page)).length, at).toBeLessThanOrEqual(1);
        else expect(await primaries(page), at).toHaveLength(buttons);
        if (most && width === 1440 && locale === "pl-PL") await isShort(page, most, '.no-row, [data-testid="question-bars"] li');
        await unfoldAll(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
        expect(await wcagViolations(page), at).toEqual([]);
        if (process.env.SHOTS && ["judged", "question"].includes(state)) await page.screenshot({ path: `${process.env.SHOTS}/round-${state}-open-${width}-${locale}-${colorScheme}.png`, fullPage: true });
      }
  });

test("[E.8] [R.14] [O.7] [M.4] a judged round credits only the page that better answers cite, and says worse as plainly as better", async ({ browser }) => {
  const member = createMember("verdicts", "member");
  const { siteId } = rounded("kowalski.example", "judged");
  const page = await newUserPage(browser, { reducedMotion: "reduce" });
  await signIn(page, member, { path: `/sites/${siteId}/round` });
  await expect(page.getByTestId("conclusion")).toHaveText("1 change helped, it is worse after 1 change.");
  const row = (place: string) => page.getByRole("row").filter({ has: page.getByRole("rowheader").filter({ hasText: place }) });
  await expect(row("/cennik")).toContainText(/14 of 36 → 24 of 36\s*Firm in buying answers\s*Helped/);
  await expect(row("/oferta")).toContainText("Worse");
  await expect(row("/kontakt")).toContainText("Dismissed");
  await expect(page.getByText(/^At point zero it was|At point zero it was/).first()).toBeAttached();
  await page.goto(`/sites/${siteId}`);
  await expect(page.locator('[data-side="better"]').first()).toBeVisible();
  await expect(page.locator('[data-side="worse"]').first()).toBeVisible();
});
