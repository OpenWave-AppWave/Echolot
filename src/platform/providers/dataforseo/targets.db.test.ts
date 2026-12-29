import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { firm, site } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { ENDPOINTS } from "./endpoints";
import { checkWebsites } from "./targets";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

it("[J.1] a second domain of a firm may be looked up like the first, and nobody else's", async () => {
  const { id: siteId } = await newSite("kowalski.example");
  await db.insert(firm).values({ siteId, name: "Serwis Nowak", host: "nowak.example", alsoHosts: ["nowak-expres.example"], reason: "added" });
  const look = (target: string) => checkWebsites(ENDPOINTS.links_summary, { target }, siteId);
  for (const host of ["nowak.example", "nowak-expres.example"]) await expect(look(host)).resolves.toBeUndefined();
  await expect(look("somebody-else.example")).rejects.toThrow("website_not_ours");
});
