import { getFormatter, getTranslations } from "next-intl/server";
import { CopyField } from "@/components/copy-field";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { submissionsOf } from "../submissions";
import { IndexNowOn, SubmitButton } from "./submission-controls";

const quiet = "text-text-secondary";

/** Who is told about changed pages, how much waits, and what the last batches came to. "Accepted" is never "indexed". */
export async function Submissions({ siteId, admin }: { siteId: string; admin: boolean }) {
  const [t, format, { source, connection, indexNow, waiting, last }] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(submissionsOf(siteId))]);
  const at = (value: Date) => format.dateTime(value, { dateStyle: "medium", timeStyle: "short" });
  const badge = (isOn: boolean) => <Badge variant={isOn ? "success" : "neutral"}>{t(isOn ? "submissions.on" : "submissions.off")}</Badge>;
  const needsAttention = <Badge variant="danger">{t("google.states.needs_attention")}</Badge>;
  const isConnected = connection?.state === "connected";
  const tellsBing = isConnected && !!source?.submitSince;
  // Switched on, but Bing refuses the key: it goes on by itself after a new one.
  const isHeld = connection?.state === "needs_attention" && !!source?.submitSince;
  const file = indexNow?.file;
  return (
    <Panel title={t("submissions.title")} description={t("submissions.about")} data-testid="submissions">
      <div className="grid grid-cols-1 gap-8 text-sm">
        <section className="grid max-w-2xl grid-cols-1 justify-items-start gap-3" data-testid="submit-bing">
          <h3 className="font-medium">{t("bing.title")}</h3>
          {isHeld ? needsAttention : badge(tellsBing)}
          <p className={quiet}>{t("submissions.bing.about")}</p>
          {isHeld && <p className="text-destructive">{t("submissions.bing.stopped", { reason: reasonText(t, connection.code) })}</p>}
          {(tellsBing || isHeld) && <p>{t("submissions.waiting", { count: waiting.bing })}</p>}
          {!isConnected && !isHeld ? <p>{t("submissions.bing.connectFirst")}</p> : admin ? <SubmitButton siteId={siteId} what={tellsBing || isHeld ? "bingOff" : "bingOn"} /> : <p>{t("submissions.bing.askAdmin")}</p>}
        </section>
        <section className="grid max-w-2xl grid-cols-1 gap-3" data-testid="submit-indexnow">
          <h3 className="font-medium">IndexNow</h3>
          <div>{indexNow?.enabledAt && indexNow.problem ? needsAttention : badge(!!indexNow?.enabledAt)}</div>
          <p className={quiet}>{t("submissions.indexnow.about")}</p>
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
              <p>{t("submissions.waiting", { count: waiting.indexnow })}</p>
              <p className={quiet}>{indexNow.sitemapAt ? t("submissions.indexnow.sitemap", { when: at(indexNow.sitemapAt) }) : t("submissions.indexnow.noSitemap")}</p>
              <div className="flex flex-wrap gap-2">
                <SubmitButton siteId={siteId} what={indexNow.problem ? "again" : "all"} />
                <SubmitButton siteId={siteId} what="off" />
              </div>
            </>
          )}
        </section>
        {(tellsBing || isHeld || indexNow?.enabledAt || last.length > 0) && (
          <section className="grid max-w-2xl grid-cols-1 gap-3" data-testid="submissions-last">
            <h3 className="font-medium">{t("submissions.last")}</h3>
            <p className={quiet}>{t("submissions.accepted")}</p>
            {!last.length ? (
              <p>{t("submissions.none")}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-3">
                {last.map(({ channel, accepted, code, sentAt, url, addresses }) => (
                  <li key={`${channel} ${sentAt.getTime()}`} className="grid gap-0.5 [overflow-wrap:anywhere]">
                    <span>{url}{addresses > 1 && ` ${t("submissions.more", { count: addresses - 1 })}`}</span>
                    <span className={`text-xs ${accepted ? "text-muted-foreground" : "text-destructive"}`}>
                      {channel === "bing" ? "Bing" : "IndexNow"}, {at(sentAt)}: {accepted ? t(code ? "submissions.keyPending" : "submissions.taken") : t("submissions.refused", { reason: reasonText(t, code) })}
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
