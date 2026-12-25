import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { indexNow, sitemapAddress } from "@/platform/db/schema";
import { files, HOUR, sent, setupOf, signal, sitemap, submit, withIndexNow } from "./fixtures";
import { submitAll, switchOff, switchOn } from "./indexnow";
import { countWaiting, submissionsOf } from "./submissions";

it("[F8.3] all pages are submitted once in 24 hours, never while IndexNow is stopped or paused, and switching off and on opens no way around", async () => {
  const { id } = await withIndexNow();
  const set = (values: Partial<typeof indexNow.$inferInsert>) => db.update(indexNow).set(values).where(eq(indexNow.siteId, id));
  await set({ problem: "indexnow_key_refused" });
  expect(await submitAll(id)).toEqual({ ok: false, error: "indexnow_stopped" });
  const retryAt = new Date(Date.now() + HOUR);
  await set({ problem: null, retryAt });
  expect(await submitAll(id)).toEqual({ ok: false, error: "indexnow_pause" });
  await switchOff(id);
  await switchOn(id, signal);
  expect((await setupOf(id)).retryAt).toEqual(retryAt);
  expect(await submitAll(id)).toEqual({ ok: false, error: "indexnow_pause" });
  await set({ retryAt: null });
  // Two presses at the same moment are one.
  const pressed = await Promise.all([submitAll(id), submitAll(id)]);
  expect(pressed).toEqual(expect.arrayContaining([{ ok: true }, { ok: false, error: "indexnow_once_a_day" }]));
  await switchOff(id);
  await switchOn(id, signal);
  expect(await submitAll(id)).toEqual({ ok: false, error: "indexnow_once_a_day" });
  // What was asked for before it was switched off is not told now.
  await db.insert(sitemapAddress).values({ siteId: id, url: "https://www.example.com/", seenAt: new Date(), isNew: false });
  expect(await countWaiting(id, "indexnow")).toBe(0);
  expect(await submitAll(id, new Date(Date.now() + 25 * HOUR))).toEqual({ ok: true });
});

it("[F8.3] what left the sitemap leaves the database after a whole reading; a partial one is said to be partial and takes nothing away", async () => {
  const site = await withIndexNow();
  const { id, host, at } = site;
  const urls = async () => (await db.select().from(sitemapAddress).where(eq(sitemapAddress.siteId, id))).map(({ url }) => url).sort();
  const readAgain = async () => {
    await db.update(indexNow).set({ sitemapAt: new Date(Date.now() - 24 * HOUR) }).where(eq(indexNow.siteId, id));
    await submit(id);
  };
  sitemap(site, "/", "/stara");
  await readAgain();
  sitemap(site, "/", "/nowa");
  await readAgain();
  expect(await urls()).toEqual([at("/"), at("/nowa")]);
  expect((await submissionsOf(id)).indexNow!.sitemapPartly).toBe(false);
  // An index with more files than are read.
  files.set(`${host}/sitemap.xml`, { text: `<sitemapindex>${[1, 2, 3, 4, 5, 6].map((n) => `<sitemap><loc>https://${host}/${n}.xml</loc></sitemap>`).join("")}</sitemapindex>` });
  for (const n of [1, 2, 3, 4, 5]) files.set(`${host}/${n}.xml`, { text: `<urlset><url><loc>https://${host}/p${n}</loc></url></urlset>` });
  await readAgain();
  expect((await submissionsOf(id)).indexNow!.sitemapPartly).toBe(true);
  expect(await urls()).toEqual([at("/"), at("/nowa"), ...[1, 2, 3, 4, 5].map((n) => at(`/p${n}`))]);
});

it("[F8.3] a site holds at most 50 000 addresses, a message 10 000, and the rest waits", async () => {
  const site = await withIndexNow();
  const { id, host } = site;
  sitemap(site, ...Array.from({ length: 49_999 }, (_, i) => `/a${i}`));
  await submit(id);
  // Two sitemaps are named, so the reading is partial, and what it brings does not fit beside what is stored.
  files.set(`${host}/robots.txt`, { text: `Sitemap: https://${host}/sitemap.xml\nSitemap: https://${host}/other.xml` });
  sitemap(site, "/b1", "/b2", "/b3");
  await db.update(indexNow).set({ sitemapAt: new Date(Date.now() - 24 * HOUR) }).where(eq(indexNow.siteId, id));
  await submit(id);
  expect(await db.$count(sitemapAddress, eq(sitemapAddress.siteId, id))).toBe(3);
  await db.delete(sitemapAddress).where(eq(sitemapAddress.siteId, id));
  await db.insert(sitemapAddress).values(Array.from({ length: 10_002 }, (_, i) => ({ siteId: id, url: site.at(`/c${i}`), seenAt: new Date(), isNew: true })));
  expect(await countWaiting(id, "indexnow")).toBe(10_002);
  await submit(id);
  expect(sent().at(-1)).toHaveLength(10_000);
  expect(await countWaiting(id, "indexnow")).toBe(2);
});
