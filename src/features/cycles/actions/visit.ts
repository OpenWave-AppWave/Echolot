"use server";

import { z } from "zod";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { markVisit } from "../visits";

/** Stores that the member has the overview of a site open. The page stays as it was drawn. */
export async function markVisitAction(siteId: string): Promise<void> {
  const { user } = await requireMember();
  const id = z.uuid().safeParse(siteId);
  if (id.success) await withoutQueryValues(markVisit(id.data, user.id));
}
