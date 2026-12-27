import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { CopyField } from "@/components/copy-field";
import { Button } from "@/components/ui/button";
import { withoutQueryValues } from "@/platform/db/client";
import { oauthClient } from "@/platform/providers/google";
import { Explain } from "@/platform/shell/explain";
import { CATALOG } from "../catalog";
import { blockedMessageOf, isSignInOnly, labelOf, messageOf } from "../message";
import { doneOf, savedStep } from "../state";
import type { Facts, GuideKey } from "../types";
import { CopyMessage } from "./copy-message";
import { DoneBadge } from "./done-badge";
import { Stepper } from "./stepper";
import { Watch } from "./watch";
import { textOf } from "./words";

/** No "Check now" of ours: their control has a button of its own, and nobody can look into the panel of Cloudflare. */
const NO_CHECK: GuideKey[] = ["search_console", "analytics", "indexnow", "cloudflare"];

/**
 * One tutorial, for a Sheet. `finish`: the control of the last step, nothing for who may not use it. `siteId`: null for a
 * tutorial of the instance. `atEnd`: values of the last step, for the message to somebody else.
 */
export async function GuideBody({ guide, siteId, facts, admin, finish, ownerLink, atEnd = [] }: { guide: GuideKey; siteId: string | null; facts: Facts; admin: boolean; finish: ReactNode; ownerLink?: ReactNode; atEnd?: string[] }) {
  const isGoogle = guide === "search_console" || guide === "analytics";
  const [t, text, done, saved, hasClient] = await Promise.all([
    getTranslations("guides"),
    textOf(guide),
    withoutQueryValues(doneOf(guide, siteId, facts)),
    withoutQueryValues(savedStep(guide, siteId)),
    isGoogle ? withoutQueryValues(oauthClient()).then(Boolean) : false,
  ]);
  const { minutes, actions, isOwnerLink } = CATALOG[guide];
  const hello = (kind: "all" | "blocked") => [t(`message.${kind}`, { title: text.title }), siteId && facts.address].filter(Boolean).join("\n");
  const signInOnly = isSignInOnly(guide, facts);
  // Whoever gets the message has to find the control of the last step.
  const here = new URL(siteId ? `/sites/${siteId}/guides?guide=${guide}` : `/settings/tools?guide=${guide}`, process.env.BETTER_AUTH_URL).href;
  /** For somebody else to do it: the owner's link of a Google tutorial works only with a client once there is no account. */
  const canHandOn = !signInOnly || (hasClient && !done.done);

  const steps = actions.flatMap((action, i) => {
    if (signInOnly && action.kind !== "finish") return [];
    // Nothing to do here before an admin adds a key: one line, not the control that would say it again.
    if (signInOnly && !hasClient)
      return (
        <p key={i}>
          {t("noGoogle")}{" "}
          {admin && (
            <Link href="/settings/tools?guide=google_client" className="underline underline-offset-4">
              {t("how")}
            </Link>
          )}
        </p>
      );
    const value = action.kind === "copy" ? action.value(facts) : "";
    return (
      <div key={i} className="grid min-w-0 gap-3">
        {signInOnly && <p>{t("signIn")}</p>}
        <p>{text.steps[i].do}</p>
        {i === 0 && !signInOnly && hasClient && <p className="text-text-secondary">{t("orButton")}</p>}
        {text.steps[i].see && <p className="text-text-secondary">{text.steps[i].see}</p>}
        {"button" in action && action.button && <p className="font-medium">{labelOf(action.button)}</p>}
        {action.kind === "open" && (
          <Button asChild variant="secondary" className="justify-self-start">
            <a href={action.url(facts)} target="_blank" rel="noreferrer">
              {t("open")}
              <span className="sr-only"> {t("newTab")}</span>
            </a>
          </Button>
        )}
        {value && <CopyField value={value} label={t("value")} />}
        {action.kind === "finish" && (
          <>
            {finish || <p>{t("forAdmin")}</p>}
            <Watch done={done.done} button={!NO_CHECK.includes(guide)} />
          </>
        )}
      </div>
    );
  });

  return (
    <div className="grid min-w-0 gap-5" data-testid="guide" data-guide={guide}>
      <div className="grid justify-items-start gap-1 text-sm">
        <p>{text.gain}</p>
        <p className="text-text-secondary">{t("minutes", { count: minutes })}</p>
        <p role="status">
          <DoneBadge guide={guide} done={done} />
        </p>
      </div>
      <Stepper key={`${siteId}:${guide}`} guide={guide} siteId={siteId} saved={saved} steps={steps} />
      {canHandOn && (
        <div className="grid min-w-0 gap-2 border-t border-border pt-3">
          {!signInOnly && (
            <Explain label={t("blocked")}>
              <ul className="grid list-disc gap-1 pl-4">
                {text.blocked.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <CopyMessage id={`guide-blocked-${guide}`} text={blockedMessageOf(CATALOG[guide], facts, hello("blocked"))} />
            </Explain>
          )}
          <Explain label={t("someoneElse")}>
            {!signInOnly && <CopyMessage id={`guide-message-${guide}`} text={messageOf(CATALOG[guide], text, facts, hello("all"), [...atEnd, here])} />}
            {isOwnerLink && ownerLink}
          </Explain>
        </div>
      )}
    </div>
  );
}
