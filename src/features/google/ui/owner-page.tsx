import { and, eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { AuthLayout } from "@/components/auth-layout";
import { FormMessage } from "@/components/form-message";
import { ToastProvider } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { carriesBing, connectedByLink, findLink } from "@/platform/auth/connect-link";
import { db, withoutQueryValues } from "@/platform/db/client";
import { bingSource, site, siteSource } from "@/platform/db/schema";
import { allow, clientIp } from "@/platform/net/rate-limit";
import { googleConnection } from "@/platform/providers/google";
import { brand } from "@/platform/shell/brand";
import { stateOf } from "../access";
import { CheckButton, ChooseForm, FinishButton, GoogleWatch, SignInButton } from "./google-controls";
import { AddressSteps, choosableOf, seesNothing } from "./google-parts";

/**
 * The page of a connect link, for a person without an account: the address of the website, its two Google sources, Bing
 * and the ways to connect them. Drawing it changes nothing and asks Google nothing, as programs that preview links open it too.
 */
export async function OwnerPage({ token, bing, outcome }: { token: string; /** The part of Bing; `isNext`: nothing of Google can be connected here now. */ bing: (isNext: boolean) => ReactNode; /** How a sign-in at Google ended, when it did not end well. */ outcome?: "denied" | "failed" }) {
  const [t, format, headerList] = await Promise.all([getTranslations(), getFormatter(), headers()]);
  const link = allow(`link-open:${clientIp(headerList)}`, 200, 15 * 60_000) ? await withoutQueryValues(findLink(token)) : ({ state: "limited" } as const);
  // The same frame when the link has ended, so that the focus and the toast of the last step stay.
  const framed = (title: string, description: string, children?: ReactNode) => (
    <ToastProvider>
      <div className="[overflow-wrap:anywhere] [&_main]:outline-none">
        <AuthLayout brand={brand} title={title} description={description}>
          {children}
        </AuthLayout>
      </div>
    </ToastProvider>
  );
  if (link.state !== "open") return framed(t(`ownerLink.closed.${link.state}.title`), t(`ownerLink.closed.${link.state}.body`));

  const [connection, all, [inBing], [about], isForBing] = await Promise.all([
    withoutQueryValues(googleConnection()),
    withoutQueryValues(stateOf(link.siteId)),
    withoutQueryValues(db.select({ confirmedBy: bingSource.confirmedBy, confirmedAt: bingSource.confirmedAt }).from(bingSource).innerJoin(siteSource, and(eq(siteSource.siteId, bingSource.siteId), eq(siteSource.kind, "bing"), eq(siteSource.state, "connected"))).where(eq(bingSource.siteId, link.siteId))),
    withoutQueryValues(db.select({ host: site.host, basePath: site.basePath }).from(site).where(eq(site.id, link.siteId))),
    withoutQueryValues(carriesBing(link.id)),
  ]);
  // A sign-in of the team that waits for its choice, with what that account sees, is not for this page.
  const sources = all.map((one) => (one.row?.facts.grant && one.linkId !== link.id ? { ...one, row: { ...one.row, facts: {} }, email: null } : one));
  const account = connection.account.name;
  const hasClient = connection.client.from !== null;
  const nameOf = (kind: "gsc" | "ga4") => t(`runs.sources.${kind}`);
  const open = sources.filter(({ state }) => state !== "connected");
  const waiting = open.filter(({ row }) => !row?.property);
  /** What the person may have no access to, and so finish without. */
  const left = [...open.map(({ kind }) => nameOf(kind)), ...(inBing || !isForBing ? [] : [t("runs.sources.bing")])];
  const isFound = ({ row }: (typeof sources)[number]) => !!row?.facts.seen?.length;
  // What is found needs no address any more, only a confirmation.
  const byAddress = account ? open.filter((one) => !one.row?.grantId && !isFound(one)) : [];
  const choosable = waiting.map(({ kind, row }) => choosableOf(kind, row?.facts.seen ?? [], t));
  const sees = waiting.filter(seesNothing);
  // Exactly one button of the page is the next step.
  const primary = choosable.some(({ proposed }) => proposed) ? "choose" : sees.length ? "signIn" : waiting.some(isFound) ? "choose" : byAddress.length ? "check" : "signIn";
  const variant = (of: string) => (primary === of ? "default" : "secondary");

  const textOf = (one: (typeof sources)[number]) => {
    const { row, state } = one;
    if (state === "connected") return t("ownerLink.connected");
    if (row?.property) return t(row.facts.lacks ? "ownerLink.lacks" : "ownerLink.attention");
    if (row?.facts.code) return t("ownerLink.lookFailed");
    if (isFound(one)) return t("google.found");
    return t("ownerLink.waits") + (row?.facts.checkedAt ? ` ${t("google.lastCheck", { when: format.dateTime(new Date(row.facts.checkedAt), { timeStyle: "short" }) })}` : "");
  };
  const badge = ({ row, state }: (typeof sources)[number]) => (state === "connected" ? (["success", "connected"] as const) : row?.property ? (["danger", "needs_attention"] as const) : (["neutral", "not_connected"] as const));

  return framed(
    t("ownerLink.title", { address: about.host + about.basePath }),
    `${t("ownerLink.about")} ${t("ownerLink.until", { when: format.dateTime(link.expiresAt, { dateStyle: "long", timeStyle: "short" }) })}`,
    <div className="grid min-w-0 gap-8" data-testid="owner-page">
      <FormMessage error={outcome && t(`google.signIn.${outcome}`)} />
      <GoogleWatch token={token} waits={byAddress.length > 0} first={sources.every(({ row }) => !row?.facts.checkedAt)} />
      <ul className="grid gap-4 text-sm">
        {sources.map((one) => {
          const [tone, word] = badge(one);
          return (
            <li key={one.kind} className="grid gap-1" data-testid={`owner-${one.kind}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{nameOf(one.kind)}</span>
                <Badge variant={tone}>{t(`google.states.${word}`)}</Badge>
              </div>
              <p className="text-text-secondary">{textOf(one)}</p>
            </li>
          );
        })}
      </ul>
      {waiting.some(isFound) && <ChooseForm token={token} sources={choosable} numbered={false} variant={variant("choose")} />}
      {account && byAddress.length > 0 && (
        <section className="grid gap-4">
          <h2 className="text-sm font-medium">{t("google.byAddress")}</h2>
          <AddressSteps kinds={byAddress.map(({ kind }) => kind)} account={account} t={t} />
          <p className="text-sm text-text-secondary">{t("ownerLink.note")}</p>
          <div>
            <CheckButton token={token} variant={variant("check")} label={t("google.checkNow")} />
          </div>
        </section>
      )}
      {hasClient && open.length > 0 && (
        <section className="grid justify-items-start gap-2">
          {account && <h2 className="text-sm font-medium">{t("google.otherMethod")}</h2>}
          <p className="text-sm text-text-secondary">{sees.length ? t("google.seesNothing", { account: sees[0].email!, sources: sees.map(({ kind }) => nameOf(kind)).join(", ") }) : t("google.byButton")}</p>
          <SignInButton token={token} variant={variant("signIn")} label={t(sees.length ? "google.otherAccount" : "google.signIn.button")} />
        </section>
      )}
      {!byAddress.length && !hasClient && open.some((one) => !isFound(one)) && <p className="text-sm">{t("ownerLink.noWay")}</p>}
      {isForBing && bing(!waiting.some(isFound) && !byAddress.length && !(hasClient && open.length))}
      {left.length > 0 && [...sources.flatMap(({ state, row }) => (row && state === "connected" ? [row] : [])), ...(inBing ? [inBing] : [])].some((one) => connectedByLink(one, link.createdAt)) && (
        <section className="grid justify-items-start gap-2">
          <p className="text-sm text-text-secondary">{t("ownerLink.finishHelp", { source: format.list(left, { type: "disjunction" }) })}</p>
          <FinishButton token={token} variant="secondary" label={t("ownerLink.finish")} />
        </section>
      )}
    </div>,
  );
}
