import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { firm, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { usOf } from "./us";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

it("[J.1] a competitor comes with its other websites", async () => {
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: await newMember() });
  await db.insert(firm).values({ siteId, name: "Serwis Nowak", host: "nowak.example", alsoHosts: ["nowak-expres.example"], reason: "added" });
  expect((await usOf(siteId)).rivals).toMatchObject([{ host: "nowak.example", alsoHosts: ["nowak-expres.example"] }]);
});
