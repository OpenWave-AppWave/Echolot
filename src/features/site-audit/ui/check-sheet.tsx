import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import type { Platform } from "@/platform/db/answer-kinds";
import type { Proof } from "../material";
import type { ResultKind } from "../outside/page-kind";
import { markOf } from "./mark";
import { type AnyCheck, nothingOf } from "./stage-parts";

/** Amounts and words of the website, in its own language. */
const IN_LANGUAGE = ["headings", "phrases", "titles", "gone", "sentences"];
/** Details whose values are codes with a text of their own. */
const CODED = { elements: "elements", proposed: "elements", features: "features", pagesMissing: "ownPages", lacks: "ownPages" } as const;
const YES = ["bingbot", "inBing", "onMapOnly", "mixed"];

/** Good for something found, not for nothing found: the screen says what and how often. */
const COUNTED = ["own_cited", "ahead_of_cited"];
/** Not shown: the first says how the page answered, the rest tell the queue which service and page a line is about. */
const HIDDEN = ["status", "services", "types", "at"];
/** One check: what it means, what was seen, on which pages, and the stored answer it stands on. */
export function CheckSheet({ check, proof, missing, settledBy, link, timeZone, language }: { check: AnyCheck; proof: Proof | null; /** What would open what nobody sees from outside, and what would settle a guess. */ missing: string; settledBy: string; /** Where a page of the website is described; null when nowhere. */ link: (address: string) => { href: string; name: string } | null; timeZone: string; language: string | null }) {
  const [t, format] = [useTranslations("audit"), useFormatter()];
  const platform = useTranslations("answers.platform");
  const { code, state, details, routes } = check;
  const nothing = nothingOf(check);
  /** Amounts of money in the way of the person's language; titles of the page tool by their own names. */
  const worded = (key: string, one: string) => {
    if (key === "prices") return one.replace(/(?<![\w./-])\d+(?:\.\d+)?(?= [A-Z]{3}\b)/g, (amount) => format.number(Number(amount)));
    return code === "meta_guidance" ? one.replace(/^(title|description):/, (_, name: "title" | "description") => `${t(`pageSheet.${name}`)}:`) : wordOf(key, one);
  };
  const wordOf = (key: string, one: string) => {
    if (key === "of") return one === "robots" ? t("everybody") : one;
    if (key === "kinds") return t(`resultKinds.${one as ResultKind}`);
    if (key === "missing" || key === "fields") return t(`listingFields.${one as "phone"}`);
    if (key in CODED) return t(`${CODED[key as "features"]}.${one as "price"}`);
    if (key === "platforms") return platform(one as Platform);
    return key === "amounts" ? one.toUpperCase() : one;
  };
  const shown = (key: string, value: string | number | string[]): ReactNode => {
    if (key === "blocked") return t(value ? "yes" : "no");
    if (YES.includes(key)) return t(value ? "gate.yes" : "gate.no");
    if (key === "known") return t("noData");
    if (key === "kilobytes" || key === "mainAt") return t("kilobytes", { size: Number(value) });
    if (key === "radius") return t("kilometres", { size: Number(value) });
    if (!Array.isArray(value)) return typeof value === "string" ? value : format.number(value, { useGrouping: key !== "status" });
    if (!value.length) return t("nothing");
    if (["of", "kinds", "missing", "fields", "platforms", ...Object.keys(CODED)].includes(key)) return value.map((one) => wordOf(key, one)).join(", ");
    return (
      <ul className="grid gap-1" lang={code === "accessibility" && key === "found" ? "en" : IN_LANGUAGE.includes(key) ? (language ?? undefined) : undefined}>
        {value.map((one, i) => <li key={`${one} ${i}`}>{worded(key, one)}</li>)}
      </ul>
    );
  };
  // Nothing was seen of a status that never came.
  const seen = state === "good" && !COUNTED.includes(code) ? [] : Object.entries(details).filter(([key]) => !HIDDEN.includes(key));
  return (
    <>
      <div className="grid justify-items-start gap-3">
        <Badge variant={markOf(check)}>{t(nothing ? "notApplicable" : `state.${state}`)}</Badge>
        {(state === "good" || state === "unknown") && !(state === "good" && COUNTED.includes(code)) && <p className="text-sm font-medium">{t(state === "good" ? "passed" : "open")}</p>}
        <p className="text-sm">{nothing ? t(`checks.${nothing}.none`) : t(`checks.${code}.what`)}</p>
        {state === "access" && <p className="text-sm">{missing}</p>}
      </div>
      {seen.length > 0 && (
        <Part title={t("seen")}>
          <Facts items={seen.map(([key, value]) => ({ key, label: t(code === "ahead_of_cited" ? "details.ahead" : `details.${key}`), value: shown(key, value), wide: Array.isArray(value) }))} />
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
      {state !== "unknown" && state !== "access" && (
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

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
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
