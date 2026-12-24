import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { siteProbe } from "@/platform/db/schema";
import { readRaw } from "@/platform/providers/raw-answer";
import { MB } from "../outside/kept";

const STORED = z.object({ type: z.enum(["image/jpeg", "image/png", "image/webp"]), base64: z.string() });
/** Null: there is none, it belongs to another site, or it is no longer kept. */
export async function pictureOf(siteId: string, probeId: string): Promise<{ type: string; bytes: Buffer } | null> {
  const [row] = await db.select({ rawId: siteProbe.rawResponseId }).from(siteProbe).where(and(eq(siteProbe.id, probeId), eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "picture")));
  if (!row?.rawId) return null;
  const { data } = STORED.safeParse(await readRaw(row.rawId, 20 * MB));
  return data ? { type: data.type, bytes: Buffer.from(data.base64, "base64") } : null;
}
