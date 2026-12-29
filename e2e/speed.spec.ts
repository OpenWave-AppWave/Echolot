import { createMember, expect, newUserPage, signIn, sql, test } from "./fixtures";
import { realSized } from "./measured";

/** Milliseconds from a click in the menu. The title needs nothing from the server, so it counts at every click; the content of a page by the middle one of its rounds: a stall of the machine hits one of them, a slow page all. */
const LIMITS = { title: 150, usual: 500, longest: 800 };
const ROUNDS = 3;

// The menu outside a site fetches every site ahead: large ones left behind would slow down the specs that follow.
test.afterEach(() => void sql("delete from site where host like 'speed-%.example'"));

type Seen = { page: string; title: number; content: number };

test("a click in the menu shows the title at once and the page soon after, on a site of real size", async ({ browser }) => {
  test.setTimeout(170_000);
  const member = createMember("speed");
  const { siteId } = realSized(`speed-${Date.now()}.example`);
  // As many phrases as a list of new topics reads, in groups of six.
  sql(`insert into phrase (site_id, text, country, language, origin, group_head, read_at, months)
    select '${siteId}', 'ekspres numer ' || i, 'PL', 'pl', 'idea', 'ekspres numer ' || i - i % 6, now(), (select jsonb_agg(jsonb_build_object('year', 2026, 'month', m, 'volume', i)) from generate_series(1, 12) m) from generate_series(0, 699) i`);
  const page = await newUserPage(browser, { viewport: { width: 1440, height: 900 } });
  await signIn(page, member);
  await page.goto(`/sites/${siteId}`);
  const menu = page.locator("aside nav a");
  await expect(menu).toHaveCount(16);
  const [home, ...others] = await menu.evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  // The links ahead of a click are fetched while nothing else happens.
  await page.waitForLoadState("networkidle");

  const seen: Seen[] = [];
  for (let round = 0; round < ROUNDS; round++) for (const href of [...others, home]) {
    seen.push(await page.evaluate((href) => new Promise<Seen>((done) => {
      const main = document.querySelector("main")!;
      const before = main.querySelector("h1")?.textContent;
      const from = performance.now();
      let title = 0;
      const look = () => {
        const [now, name] = [performance.now() - from, main.querySelector("h1")?.textContent];
        if (!title && name && name !== before) title = now;
        // Ten seconds is no answer at all: it is reported and fails below.
        if ((title && location.pathname === href && !main.querySelector(".skeleton")) || now > 10_000) done({ page: href.split("/").slice(3).join("/") || "overview", title: Math.round(title || now), content: Math.round(now) });
        else requestAnimationFrame(look);
      };
      document.querySelector<HTMLAnchorElement>(`aside nav a[href="${href}"]`)!.click();
      requestAnimationFrame(look);
    }), href));
    // The page also draws what it left out of the first look, and a person reads for a while.
    await page.waitForTimeout(300);
  }

  const middle = (all: number[]) => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)];
  const pages = [...Map.groupBy(seen, (one) => one.page)].map(([name, all]) => ({ page: name, content: middle(all.map(({ content }) => content)) }));
  const slowest = pages.toSorted((a, b) => b.content - a.content);
  const report = JSON.stringify({ pages: slowest, seen });
  expect(Math.max(...seen.map(({ title }) => title)), report).toBeLessThanOrEqual(LIMITS.title);
  expect(slowest[Math.floor(pages.length / 4)].content, report).toBeLessThan(LIMITS.usual);
  expect(slowest[0].content, report).toBeLessThanOrEqual(LIMITS.longest);
});
