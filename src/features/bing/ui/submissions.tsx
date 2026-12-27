import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { CopyField } from "@/components/copy-field";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { submissionsOf } from "../submissions";
import { IndexNowOn, SubmitButton } from "./submission-controls";

const quiet = "text-text-secondary";
type T = Awaited<ReturnType<typeof getTranslations<never>>>;
const needsAttention = (t: T) => <Badge variant="danger">{t("google.states.needs_attention")}</Badge>;

/** The key, the file to put on the website and the check of it, or what IndexNow came to once it is on. Used by the card and by its tutorial. `children`: what stands under the badge. */
export async function IndexNowSetup({ siteId, children }: { siteId: string; children?: ReactNode }) {
  const [t, format, { indexNow }] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(submissionsOf(siteId))]);
  const at = (value: Date) => format.dateTime(value, { dateStyle: "medium", timeStyle: "short" });
  const file = indexNow?.file;
  return (
    <>
      <div>{indexNow?.enabledAt && indexNow.problem ? needsAttention(t) : <Badge variant={indexNow?.enabledAt ? "success" : "neutral"}>{t(indexNow?.enabledAt ? "submissions.on" : "submissions.off")}</Badge>}</div>
      {children}
      {!indexNow && <div><SubmitButton siteId={siteId} what="key" /></div>}
      {indexNow && file && !indexNow.enabledAt && (
        <>
          <p>{t("submissions.indexnow.steps")}</p>
          {([["name", `${indexNow.key}.txt`], ["content", indexNow.key], ["address", file]] as const).map(([part, value]) => (
            <div key={part} className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">{t(`submissions.indexnow.${part}`)}</p>
              <CopyField label={t(`submissions.indexnow.${part}`)} value={value} />
            </div>
          ))}
          <IndexNowOn siteId={siteId} />
        </>
      )}
      {indexNow?.enabledAt && (
        <>
          {indexNow.problem ? (
            <p className="text-destructive">{t("submissions.indexnow.stopped", { reason: reasonText(t, indexNow.problem) })} <span className="[overflow-wrap:anywhere]">{file}</span></p>
          ) : (
            <p className={`${quiet} [overflow-wrap:anywhere]`}>{t("submissions.indexnow.checked", { when: at(indexNow.checkedAt!), file: file! })}</p>
          )}
          <p>{t("submissions.waiting", { count: indexNow.waiting })}</p>
          {indexNow.pausedUntil && !indexNow.problem && <p className={quiet}>{t("submissions.paused", { when: at(indexNow.pausedUntil) })}</p>}
          <p className={quiet}>{indexNow.sitemapAt ? t("submissions.indexnow.sitemap", { when: at(indexNow.sitemapAt) }) : t("submissions.indexnow.noSitemap")}{indexNow.sitemapAt && indexNow.sitemapPartly && ` ${t("submissions.indexnow.partly")}`}</p>
          {!indexNow.problem && !indexNow.pausedUntil && indexNow.nextAll && <p className={quiet}>{t("submissions.indexnow.nextAll", { when: at(indexNow.nextAll) })}</p>}
          <div className="flex flex-wrap gap-2">
            {indexNow.problem ? <SubmitButton siteId={siteId} what="again" /> : !indexNow.pausedUntil && !indexNow.nextAll && <SubmitButton siteId={siteId} what="all" />}
            <SubmitButton siteId={siteId} what="off" />
          </div>
        </>
      )}
    </>
  );
}

/** Who is told about changed pages, how much waits, and what the last batches came to. "Accepted" is never "indexed". */
export async function Submissions({ siteId, admin, help }: { siteId: string; admin: boolean; /** The way to the tutorial of IndexNow, while it is off. */ help?: ReactNode }) {
  const [t, format, { bing, indexNow, last }] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(submissionsOf(siteId))]);
  const at = (value: Date) => format.dateTime(value, { dateStyle: "medium", timeStyle: "short" });
  const badge = (isOn: boolean) => <Badge variant={isOn ? "success" : "neutral"}>{t(isOn ? "submissions.on" : "submissions.off")}</Badge>;
  const isConnected = bing.state === "connected";
  const isOn = !!bing.source?.submitSince;
  // Switched on, but Bing refuses the key or has the website under another address.
  const isHeld = isOn && (bing.state === "needs_attention" || (isConnected && !bing.matches));
  const tellsBing = isOn && isConnected && !isHeld;
  const canSwitch = isHeld || (isConnected && (isOn || bing.matches));
  return (
    <Panel data-testid="submissions">
      <div className="grid grid-cols-1 gap-8 text-sm">
        <p className="max-w-[56ch] text-xs text-muted-foreground">{t("submissions.about")}</p>
        <section className="grid max-w-2xl grid-cols-1 justify-items-start gap-3" data-testid="submit-bing">
          <h3 className="font-medium">{t("bing.title")}</h3>
          {isHeld ? needsAttention(t) : badge(tellsBing)}
          <p className={quiet}>{t("submissions.bing.about")}</p>
          {isConnected && !bing.matches ? <p className={isHeld ? "text-destructive" : undefined}>{t("submissions.bing.mismatch", { site: bing.source!.siteUrl })}</p> : isHeld && <p className="text-destructive">{t("submissions.bing.stopped", { reason: reasonText(t, bing.code) })}</p>}
          {isOn && (tellsBing || isHeld) && <p>{t("submissions.waiting", { count: bing.waiting })}</p>}
          {tellsBing && bing.waiting > 0 && (bing.pausedUntil ? <p className={quiet}>{t("submissions.paused", { when: at(bing.pausedUntil) })}</p> : bing.isQuotaUsed && <p className={quiet}>{t("submissions.bing.quotaUsed", { when: at(bing.source!.quotaReadAt!) })}</p>)}
          {!canSwitch ? isConnected ? null : <p>{t("submissions.bing.connectFirst")}</p> : admin ? <SubmitButton siteId={siteId} what={tellsBing || isHeld ? "bingOff" : "bingOn"} /> : <p>{t("submissions.bing.askAdmin")}</p>}
        </section>
        <section className="grid max-w-2xl grid-cols-1 gap-3" data-testid="submit-indexnow">
          <h3 className="font-medium">IndexNow</h3>
          <IndexNowSetup siteId={siteId}>
            <p className={quiet}>{t("submissions.indexnow.about")}</p>
          </IndexNowSetup>
          {!indexNow?.enabledAt && help}
        </section>
        {(tellsBing || isHeld || indexNow?.enabledAt || last.length > 0) && (
          <section className="grid max-w-2xl grid-cols-1 gap-3" data-testid="submissions-last">
            <h3 className="font-medium">{t("submissions.last")}</h3>
            <p className={quiet}>{t("submissions.accepted")}</p>
            {!last.length ? (
              <p>{t("submissions.none")}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-3">
                {last.map(({ channel, accepted, code, isKnown, sentAt, url, addresses }) => (
                  <li key={`${channel} ${sentAt.getTime()}`} className="grid gap-0.5 [overflow-wrap:anywhere]">
                    <span>{url}{addresses > 1 && ` ${t("submissions.more", { count: addresses - 1 })}`}</span>
                    <span className={`text-xs ${accepted || !isKnown ? "text-muted-foreground" : "text-destructive"}`}>
                      {channel === "bing" ? "Bing" : "IndexNow"}, {at(sentAt)}: {accepted ? t(code ? "submissions.keyPending" : "submissions.taken") : !isKnown ? t("submissions.unknown") : t("submissions.refused", { reason: reasonText(t, code) })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </Panel>
  );
}
