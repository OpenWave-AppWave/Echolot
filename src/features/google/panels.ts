import { and, eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { PANEL_SETTINGS, panelConfirmation, type PanelSetting, user } from "@/platform/db/schema";

/** Every setting that is looked at by hand, with who confirmed it and when; null where nobody did. */
export async function panelSettings(siteId: string) {
  const rows = await db.select({ setting: panelConfirmation.setting, at: panelConfirmation.at, by: user.name }).from(panelConfirmation).innerJoin(user, eq(user.id, panelConfirmation.by)).where(eq(panelConfirmation.siteId, siteId));
  return PANEL_SETTINGS.map((setting) => ({ setting, confirmed: rows.find((row) => row.setting === setting) ?? null }));
}

export async function confirmPanel(siteId: string, setting: PanelSetting, by: string) {
  const values = { at: new Date(), by };
  await db.insert(panelConfirmation).values({ siteId, setting, ...values }).onConflictDoUpdate({ target: [panelConfirmation.siteId, panelConfirmation.setting], set: values });
}

export async function unconfirmPanel(siteId: string, setting: PanelSetting) {
  await db.delete(panelConfirmation).where(and(eq(panelConfirmation.siteId, siteId), eq(panelConfirmation.setting, setting)));
}
