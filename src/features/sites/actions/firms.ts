"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { addDomain, addFirm, removeDomain } from "../recognition/firms";

const ADDED = z.object({ address: z.string().trim().min(1).max(2048), name: z.string().trim().max(200), /** Whose other website it is. Null: of a firm that is not on the list. */ firmId: z.uuid().nullable() });

export async function addFirmAction(siteId: string, values: unknown): Promise<Result> {
  await requireMember();
  const [site, input] = [z.uuid().safeParse(siteId), ADDED.safeParse(values)];
  if (!site.success) return { ok: false, error: "site_gone" };
  if (!input.success) return { ok: false, error: "address_invalid" };
  const { address, name, firmId } = input.data;
  const result = await withoutQueryValues(firmId ? addDomain(site.data, firmId, address) : addFirm(site.data, address, { name }));
  if (result.ok) revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}

export async function removeDomainAction(siteId: string, firmId: string, host: string): Promise<Result> {
  await requireMember();
  const input = z.tuple([z.uuid(), z.uuid(), z.string().max(2048)]).safeParse([siteId, firmId, host]);
  if (!input.success) return { ok: false, error: "firm_gone" };
  const result = await withoutQueryValues(removeDomain(...input.data));
  if (result.ok) revalidatePath(`/sites/${input.data[0]}`, "layout");
  return result;
}
