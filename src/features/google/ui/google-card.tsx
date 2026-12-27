import { eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { FormMessage } from "@/components/form-message";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { googleConnection } from "@/platform/providers/google";
import { reasonText } from "@/platform/providers/reasons";
import { isHeld, stateOf } from "../access";
import { skipGoogleAction } from "../actions/connect";
import { ChangeButton, CheckButton, ChooseForm, GoogleWatch, SignInButton } from "./google-controls";
import { AddressSteps, choosableOf, seesNothing } from "./google-parts";

const BADGE = { connected: "success", not_connected: "neutral", needs_attention: "danger", skipped: "neutral" } as const;

type Shown = {
  siteId: string;
  admin: boolean;
  /** The step of a new site: with the way to the site's real next step, and past what is not connected. */
  step?: { said: string | null; next: { href: string; label: string }; approved: boolean };
  /** How a sign-in at Google ended, when it did not end well. */
  outcome?: "denied" | "failed";
  /** The way to the tutorial of a source that is not connected; `saysUnknown`: the card says by itself what is not known. */
  help?: (kind: "gsc" | "ga4", saysUnknown: boolean) => ReactNode;
  /** While the app has no Google key: for an admin, the way to the tutorial of the client. */
  keyHelp?: ReactNode;
  /** One source without the panel around it, for the last step of its tutorial. */
  only?: "gsc" | "ga4";
};

/** Search Console and Analytics of one site: what each source is, and the one step that goes on. */
export async function GoogleCard({ siteId, admin, step, outcome, help, keyHelp, only }: Shown) {
  const [t, format, connection, all, [address]] = await Promise.all([
    getTranslations(),
    getFormatter(),
    withoutQueryValues(googleConnection()),
    withoutQueryValues(stateOf(siteId)),
    withoutQueryValues(db.select({ host: site.host, basePath: site.basePath }).from(site).where(eq(site.id, siteId))),
  ]);
  if (!address) return null;
  const sources = all.filter(({ kind }) => !only || kind === only);
  const account = connection.account.name;
  const hasClient = connection.client.from !== null;
  const hasWay = account !== null || hasClient;
  const nameOf = (kind: "gsc" | "ga4") => t(`runs.sources.${kind}`);

  const open = sources.filter(({ state }) => state === "not_connected" || state === "needs_attention");
  const waiting = sources.filter(({ state }) => state === "not_connected");
  // A source read by a signed-in account comes back by signing in again, not by the address.
  const byAddress = account ? open.filter(({ row }) => !row?.grantId) : [];
  const connected = sources.filter(({ state }) => state === "connected");
  const settled = sources.every(({ state }) => state !== "not_connected");
  const choosable = waiting.map(({ kind, row }) => choosableOf(kind, row?.facts.seen ?? [], t));
  const hasChoices = hasWay && choosable.some(({ options }) => options.length);
  /** Signed in, looked, and nothing of the site is there. */
  const sees = waiting.filter(seesNothing);
  // Exactly one button of the card is the next step.
  const primary = settled && step ? "next" : hasChoices && choosable.some(({ proposed }) => proposed) ? "choose" : sees.length ? "other" : hasChoices ? "choose" : waiting.length && account ? "check" : waiting.length && hasClient ? "signIn" : step ? "skip" : null;
  const variant = (of: string) => (primary === of ? "default" : "secondary");

  const isFound = (row: (typeof sources)[number]["row"]) => !!row?.facts.seen?.some(({ matches }) => matches);
  /** Something is looked for on its own: only then is it said how often. */
  const watched = byAddress.some(({ state, row }) => state === "not_connected" && !isFound(row) && !!row?.watchUntil && row.watchUntil > new Date());
  const numbered = waiting.some(({ kind }) => kind === "ga4");
  const choose = <ChooseForm siteId={siteId} sources={choosable} numbered={numbered} variant={variant("choose")} />;
  /** How fresh the word "waiting" is. */
  const looked = (at?: string) => (at ? ` ${t("google.lastCheck", { when: format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short" }) })}` : "");

  const failedLook = (row: (typeof sources)[number]["row"]) => (row?.facts.code ? ` ${t("google.lookFailed", { reason: reasonText(t, row.facts.code) })}${looked(row.facts.checkedAt)}` : "");

  const about = ({ kind, row, state, code, email }: (typeof sources)[number]) => {
    if (state === "connected") {
      // What was read is what is stored: nothing is called read before a reading has stored it.
      const read = isHeld(row) && row!.dataUntil ? t("google.dataUntil", { when: format.dateTime(new Date(`${row!.dataUntil}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" }) }) : t(isHeld(row) && row!.sync.history ? "google.readNothing" : "google.notRead");
      return `${t("google.reads", { property: row!.name || row!.property!, account: email ?? account ?? "" })} ${read}${row!.confirmedBy === null ? ` ${t("google.byOwner", { property: row!.property! })}` : ""}${failedLook(row)}`;
    }
    if (state === "needs_attention") {
      if (row?.facts.lacks) return t("google.lacks", { account: row.facts.lacks, property: row.name || row.property! });
      return t(`google.stopped.${kind}`, { reason: reasonText(t, code) }) + (row?.dataUntil ? ` ${t("google.kept")}` : "") + failedLook(row);
    }
    if (state === "skipped") return t(`google.unknown.${kind}`);
    if (!hasWay) return t("google.noKey");
    if (row?.facts.code) return failedLook(row).trim();
    if (row?.facts.disconnected) return t("google.disconnected");
    if (isFound(row)) return t("google.found");
    if (row?.facts.seen?.length) return t("google.chooseOne");
    if (!account) return t("google.signInFirst");
    return t("google.waits") + looked(row?.facts.checkedAt);
  };
  const action = ({ kind, row, state }: (typeof sources)[number]) => {
    const name = nameOf(kind);
    const change = (to: "skip" | "unskip" | "disconnect") => <ChangeButton siteId={siteId} kind={kind} change={to} label={t(`google.${to === "unskip" ? "add" : to}`)} name={name} kept={!!row?.dataUntil} />;
    if (state === "connected") return change("disconnect");
    if (state === "skipped") return change("unskip");
    if (state === "not_connected") return change("skip");
    // Without the client nobody can sign in, and without the key nothing is checked by the address.
    const signIn = hasClient && (row?.grantId || row?.facts.lacks) ? <SignInButton siteId={siteId} variant="secondary" label={t(row.facts.lacks ? "google.otherAccount" : "google.reconnect")} name={name} /> : null;
    return (
      <div className="flex flex-wrap gap-2">
        {signIn}
        {!row?.grantId && account && <CheckButton siteId={siteId} variant="secondary" label={t("google.checkAgain")} name={name} />}
        {change("disconnect")}
        {change("skip")}
      </div>
    );
  };

  const stateWords = (one: (typeof sources)[number]) => (
    <div className="grid min-w-0 flex-1 basis-52 justify-items-start gap-1">
      <Badge variant={BADGE[one.state]}>{t(`google.states.${one.state}`)}</Badge>
      <span className="text-text-secondary">{about(one)}</span>
      {one.state !== "connected" && help?.(one.kind, one.state === "skipped" || (!!step && !settled))}
    </div>
  );
  const table = (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("google.source")}</TableHead>
          <TableHead className="w-full">{t("google.state")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sources.map((one) => (
          <TableRow key={one.kind} data-testid={`google-${one.kind}`}>
            <TableCell className="align-top font-medium whitespace-normal">{nameOf(one.kind)}</TableCell>
            <TableCell className="align-top whitespace-normal [overflow-wrap:anywhere]">
              {/* On a narrow screen the action goes under the words: beside them it would lie on the badge. */}
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                {stateWords(one)}
                {action(one)}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
  const body = (
    <div className="grid gap-5" data-testid={only && "google-connect"}>
      {step?.said && <p className="text-sm">{step.said}</p>}
      <FormMessage error={outcome && open.length ? t(`google.signIn.${outcome}`) : null} />
      {(hasWay || sources.some(({ row }) => row?.property)) && <GoogleWatch siteId={siteId} waits={account !== null && waiting.some(({ row }) => !isFound(row))} first={sources.every(({ row }) => !row)} />}
      {only
        ? sources.map((one) => (
            <div key={one.kind} className="flex flex-wrap items-start gap-x-4 gap-y-2 text-sm [overflow-wrap:anywhere]" data-testid={`google-${one.kind}`}>
              {stateWords(one)}
              {/* Skipping and disconnecting are not steps of a tutorial. */}
              {(one.state === "skipped" || one.state === "needs_attention") && action(one)}
            </div>
          ))
        : table}
      {account === null && admin && open.length > 0 && keyHelp}

      {connected.length > 0 && (
        <Facts
          items={connected.map(({ kind, row }) => ({
            key: kind,
            label: t("google.property", { source: nameOf(kind) }),
            value: (
              <>
                {row!.property}
                {kind === "ga4" && row!.timeZone && <span className="block text-text-secondary">{t("google.timeZone", { zone: row!.timeZone })}</span>}
                {row!.facts.matches === false && <span className="block text-destructive">{t(`google.mismatch.${kind}`, { address: address.host + address.basePath })}</span>}
              </>
            ),
          }))}
        />
      )}

      {sees.length > 0 && (
        <div className="grid justify-items-start gap-2">
          <p className="text-sm [overflow-wrap:anywhere]">{t("google.seesNothing", { account: sees[0].email!, sources: sees.map(({ kind }) => nameOf(kind)).join(", ") })}</p>
          <SignInButton siteId={siteId} variant={variant("other")} label={t("google.otherAccount")} />
        </div>
      )}
      {hasChoices && choose}

      {only && waiting.length > 0 && account && (
        <div>
          <CheckButton siteId={siteId} variant={variant("check")} label={t("google.checkNow")} />
        </div>
      )}
      {!only && account && byAddress.length > 0 && (
        <div className="grid gap-4">
          <h3 className="text-sm font-medium">{t("google.byAddress")}</h3>
          <AddressSteps kinds={byAddress.map(({ kind }) => kind)} account={account} t={t} />
          {waiting.length > 0 && (
            <>
              {watched && <p className="text-sm text-text-secondary">{t("google.addressNote")}</p>}
              <div>
                <CheckButton siteId={siteId} variant={variant("check")} label={t("google.checkNow")} />
              </div>
            </>
          )}
        </div>
      )}
      {waiting.length > 0 && hasClient && !sees.length && (
        <div className="grid justify-items-start gap-2">
          {!only && account && <h3 className="text-sm font-medium">{t("google.otherMethod")}</h3>}
          {!only && <p className="text-sm text-text-secondary">{t("google.byButton")}</p>}
          <SignInButton siteId={siteId} variant={variant("signIn")} label={t("google.signIn.button")} />
        </div>
      )}
      {!hasChoices && hasWay && numbered && choose}
      {open.length > 0 && !hasWay && (
        <p className="text-sm">
          {t(admin ? "google.addKey" : "google.askAdmin")}{" "}
          {admin && (
            <Link href="/settings/tools" className="underline underline-offset-4">
              {t("google.toTools")}
            </Link>
          )}
        </p>
      )}

      {step &&
        (settled ? (
          <div>
            <Link href={step.next.href} className={buttonVariants()}>
              {step.next.label}
            </Link>
          </div>
        ) : (
          <form action={skipGoogleAction.bind(null, siteId)} className="grid justify-items-start gap-2">
            <p className="max-w-[56ch] text-sm text-text-secondary">
              {waiting.map(({ kind }) => t(`google.unknown.${kind}`)).join(" ")} {t("google.later")}
            </p>
            <Button type="submit" variant={variant("skip")}>
              {t(step.approved ? "google.skipBack" : "google.skipOn")}
            </Button>
          </form>
        ))}
    </div>
  );
  return only ? (
    body
  ) : (
    <Panel title={step && t("google.title")} description={step && t("google.about")} data-testid="google-card">
      {!step && <p className="max-w-[56ch] pb-4 text-xs text-muted-foreground">{t("google.about")}</p>}
      {body}
    </Panel>
  );
}

/** The state of one source and the one step that connects it, for the last step of its tutorial. */
export const GoogleConnect = ({ siteId, kind, admin }: { siteId: string; kind: "gsc" | "ga4"; admin: boolean }) => <GoogleCard siteId={siteId} admin={admin} only={kind} />;
