"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { GOOGLE_KINDS } from "@/platform/db/schema";
import { allow, clientIp } from "@/platform/net/rate-limit";
import { checkSite, chooseProperty } from "../access";
import { LINK_CONSENT_COOKIE, LINK_CONSENT_SECONDS, startLinkConsent } from "../oauth";
import { createLink, findLink, finishLink, type OpenLink, revokeLink } from "../owner-link";

const WINDOW = 15 * 60_000;
const gone = { ok: false, error: "site_gone" } as const;
const tooMany = { ok: false, error: "rate_limited" } as const;
const choices = z.array(z.object({ kind: z.enum(GOOGLE_KINDS), property: z.string().min(1).max(2048) })).min(1).max(2);

/** For members: the address is shown once. */
export async function createLinkAction(siteId: string): Promise<Result<{ url: string }>> {
  const session = await requireMember();
  if (!allow(`google-change:${session.user.id}`, 60, 10 * 60_000)) return tooMany;
  if (!z.uuid().safeParse(siteId).success) return gone;
  const made = await withoutQueryValues(createLink(signedIn(session), siteId));
  if (!made.ok) return made;
  revalidatePath(`/sites/${siteId}`, "layout");
  return { ok: true, url: new URL(`/connect/${made.token}`, process.env.BETTER_AUTH_URL).toString() };
}

export async function revokeLinkAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  if (!allow(`google-change:${user.id}`, 60, 10 * 60_000)) return tooMany;
  if (!z.uuid().safeParse(siteId).success) return gone;
  await withoutQueryValues(revokeLink(siteId));
  revalidatePath(`/sites/${siteId}`, "layout");
  return { ok: true };
}

/**
 * For whoever holds an open link: the token is all they have, so each step asks about it. Tries are counted per
 * visitor before the token is looked at, and per link, as every step may ask Google. The page is drawn again whatever
 * happened, so a link that ended says so.
 */
async function withLink<T extends object>(token: string, work: (link: OpenLink) => Promise<Result<T>>): Promise<Result<T>> {
  if (!allow(`link-use:${clientIp(await headers())}`, 60, WINDOW)) return tooMany;
  const link = await withoutQueryValues(findLink(token));
  const result = link.state !== "open" ? ({ ok: false, error: "link_closed" } as const) : !allow(`link-calls:${link.id}`, 60, WINDOW) ? tooMany : await withoutQueryValues(work(link));
  revalidatePath("/connect/[token]", "page");
  return result;
}

/** Public: looks at Google for whoever holds an open link. */
export async function checkByLinkAction(token: string): Promise<Result> {
  return withLink(token, async (link) => {
    await checkSite(link.siteId, { opened: true, link: link.id });
    await finishLink(link);
    return { ok: true };
  });
}

/** Public: connects a property of the site for whoever holds its open link. */
export async function chooseByLinkAction(token: string, values: unknown): Promise<Result> {
  const input = choices.safeParse(values);
  if (!input.success) return { ok: false, error: "google_property_unseen" };
  return withLink(token, async (link) => {
    let refused: Result | null = null;
    for (const { kind, property } of input.data) {
      const result = await chooseProperty(link.siteId, kind, { property }, { link: link.id });
      // Why Google refused is about this instance: it is not told outside the team.
      if (!result.ok) refused ??= { ok: false, error: result.error };
    }
    await finishLink(link);
    return refused ?? { ok: true };
  });
}

/** Public: for whoever holds an open link, the address of Google's consent screen; the browser goes there itself. */
export async function signInByLinkAction(token: string): Promise<Result<{ url: string }>> {
  return withLink<{ url: string }>(token, async () => {
    const started = await startLinkConsent(token);
    if (!started) return { ok: false, error: "google_no_client" };
    (await cookies()).set(LINK_CONSENT_COOKIE, started.cookie, { httpOnly: true, sameSite: "lax", secure: process.env.BETTER_AUTH_URL?.startsWith("https:"), path: "/api/google", maxAge: LINK_CONSENT_SECONDS });
    return { ok: true, url: started.url };
  });
}

/** Public: whoever holds an open link has only one source, and uses the link up. */
export async function finishByLinkAction(token: string): Promise<Result> {
  return withLink(token, async (link) => ((await finishLink(link, true)) ? { ok: true } : { ok: false, error: "link_closed" }));
}
