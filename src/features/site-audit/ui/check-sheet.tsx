import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import type { Proof } from "../material";
import { COUNTED, detailsIn } from "./detail-words";
import { markOf } from "./mark";
import { type AnyCheck, nothingOf, type T } from "./stage-parts";

/** One check: what it means, what was seen, on which pages, and the stored answer it stands on. */
export function CheckSheet({ check, proof, missing, settledBy, link, timeZone, language }: { check: AnyCheck; proof: Proof | null; /** What would open what nobody sees from outside, and what would settle a guess. */ missing: string; settledBy: string; /** Where a page of the website is described; null when nowhere. */ link: (address: string) => { href: string; name: string } | null; timeZone: string; language: string | null }) {
  const [root, t, format] = [useTranslations() as T, useTranslations("audit"), useFormatter()];
  const { code, state, details, routes } = check;
  const nothing = nothingOf(check);
  // Nothing was seen of a status that never came.
  const seen = state === "good" && !COUNTED.includes(code) ? [] : detailsIn(check, { t: root, format, language });
  return (
    <>
      <div className="grid justify-items-start gap-3">
        <Badge variant={markOf(check)}>{t(nothing ? "notApplicable" : `state.${state}`)}</Badge>
        {(state === "good" || state === "unknown") && !(state === "good" && COUNTED.includes(code)) && <p className="text-sm font-medium">{t(state === "good" ? "passed" : "open")}</p>}
        <p className="text-sm">{nothing ? t(`checks.${nothing}.none`) : t(`checks.${code}.what`)}</p>
        {(state === "access" || (code === "bing_current" && state === "unknown")) && <p className="text-sm">{missing}</p>}
      </div>
      {seen.length > 0 && (
        <Part title={t("seen")}>
          <Facts items={seen.map(({ key, label, value, lang }) => ({ key, label, value: Array.isArray(value) ? <ul className="grid gap-1" lang={lang}>{value.map((one, i) => <li key={`${one} ${i}`}>{one}</li>)}</ul> : value, wide: Array.isArray(details[key]) }))} />
        </Part>
      )}
      {routes.length > 0 && (
        <Part title={t("pagesTitle")}>
          <ul className="grid gap-1.5 text-sm">
            {routes.map((address) => {
              const page = link(address);
              return <li key={address} className="[overflow-wrap:anywhere]">{page ? <Link href={page.href} scroll={false} className="underline underline-offset-4">{page.name}</Link> : address}</li>;
            })}
          </ul>
        </Part>
      )}
      {state === "maybe" && <Part title={t("settledTitle")}><p className="text-sm">{settledBy}</p></Part>}
      {(state !== "unknown" || !!details.contradicted) && state !== "access" && (
        <Part title={t("evidence")}>
          {proof ? (
            <Facts
              items={[
                { key: "tool", label: t("evidenceTool"), value: t(`tool.${proof.tool}`) },
                { key: "at", label: t("evidenceAt"), value: format.dateTime(proof.measuredAt, { dateStyle: "long", timeStyle: "short", timeZone }) },
                ...(asked(proof.parameters) ? [{ key: "address", label: t(proof.parameters.url ? "evidenceAddress" : "evidenceAsked"), value: asked(proof.parameters), wide: true }] : []),
                ...(proof.parameters.status ? [{ key: "status", label: t("details.status"), value: `${proof.parameters.status}` }] : []),
                ...(proof.parameters.final && proof.parameters.final !== proof.parameters.url ? [{ key: "final", label: t("pageSheet.leads"), value: `${proof.parameters.final}`, wide: true }] : []),
                ...(proof.parameters.agent ? [{ key: "agent", label: t("evidenceAgent"), value: proof.parameters.agent === "browser" ? t("browser") : `${proof.parameters.agent}` }] : []),
                ...(proof.parameters.device ? [{ key: "device", label: t("evidenceDevice"), value: t(proof.parameters.device === "mobile" ? "mobile" : "desktop") }] : []),
              ]}
            />
          ) : (
            <p className="text-sm text-text-secondary">{t("noEvidence")}</p>
          )}
        </Part>
      )}
    </>
  );
}

export function Part({ title, help, children }: { title: string; help?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      {children}
    </section>
  );
}

/** What a stored question was about: a page, words, a website, or several. */
function asked({ url, keyword, target, targets, title, filters, target1, categories }: Record<string, unknown>): string {
  if (categories) return [categories].flat().join(", ");
  const about = url ?? keyword ?? target ?? title ?? target1 ?? (Array.isArray(filters) ? filters[2] : undefined) ?? targets;
  return about === undefined ? "" : typeof about === "object" && about ? Object.values(about).join(", ") : `${about as string}`;
}
