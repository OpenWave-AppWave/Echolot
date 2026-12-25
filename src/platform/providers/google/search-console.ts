import { z } from "zod";
import { GoogleError } from "./errors";
import { get } from "./http";

const LIST = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string() })).default([]) });

/** The properties the token may read. One added but never verified shows nothing. */
export async function listSites(token: string): Promise<string[]> {
  const parsed = LIST.safeParse(await get("webmasters", "/webmasters/v3/sites", token));
  if (!parsed.success) throw new GoogleError("not_understood");
  return parsed.data.siteEntry.filter(({ permissionLevel }) => permissionLevel !== "siteUnverifiedUser").map(({ siteUrl }) => siteUrl);
}
