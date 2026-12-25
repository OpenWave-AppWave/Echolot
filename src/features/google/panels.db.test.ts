import { afterAll, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { PANEL_SETTINGS } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { confirmPanel, panelSettings, unconfirmPanel } from "./panels";

afterAll(() => db.$client.end());

it("[P.4] a confirmation keeps the date and the person, belongs to one site, and can be renewed or taken back", async () => {
  const [{ id }, other, by] = [await newSite("panels.example"), await newSite("panels-other.example"), await newMember()];
  const of = async (siteId: string) => (await panelSettings(siteId)).filter(({ confirmed }) => confirmed);
  expect((await panelSettings(id)).map(({ setting }) => setting)).toEqual([...PANEL_SETTINGS]);
  await confirmPanel(id, "gsc_ai", by);
  const [{ setting, confirmed }] = await of(id);
  expect([setting, confirmed!.by]).toEqual(["gsc_ai", "Ola"]);
  expect(Date.now() - confirmed!.at.getTime()).toBeLessThan(60_000);
  expect(await of(other.id)).toEqual([]);
  await confirmPanel(id, "gsc_ai", await newMember());
  expect((await of(id))[0].confirmed!.at.getTime()).toBeGreaterThanOrEqual(confirmed!.at.getTime());
  await unconfirmPanel(id, "gsc_ai");
  expect(await of(id)).toEqual([]);
});
