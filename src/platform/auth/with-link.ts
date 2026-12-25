import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import type { Result } from "@/platform/auth/access";
import { findLink, type OpenLink } from "@/platform/auth/connect-link";
import { withoutQueryValues } from "@/platform/db/client";
import { allow, clientIp } from "@/platform/net/rate-limit";

const WINDOW = 15 * 60_000;
const tooMany = { ok: false, error: "rate_limited" } as const;

/**
 * For whoever holds an open link: the token is all they have, so each step asks about it. Tries are counted per
 * visitor before the token is looked at, and per link, as every step may ask a provider. The page is drawn again whatever
 * happened, so a link that ended says so.
 */
export async function withLink<T extends object>(token: string, work: (link: OpenLink) => Promise<Result<T>>): Promise<Result<T>> {
  if (!allow(`link-use:${clientIp(await headers())}`, 60, WINDOW)) return tooMany;
  const link = await withoutQueryValues(findLink(token));
  const result = link.state !== "open" ? ({ ok: false, error: "link_closed" } as const) : !allow(`link-calls:${link.id}`, 60, WINDOW) ? tooMany : await withoutQueryValues(work(link));
  revalidatePath("/connect/[token]", "page");
  return result;
}
