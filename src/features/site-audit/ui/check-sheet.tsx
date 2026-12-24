import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import { reasonText } from "@/platform/providers/reasons";
import type { Check } from "../checks";
import type { Measured } from "../stage";
import { SETTLED_BY } from "../codes";
import { markOf } from "./mark";

/** One check: what it means, what was seen, on which pages, and the stored answer it stands on. */
export function CheckSheet({ check, measured, pageLink, timeZone, language }: { check: Check; measured: Measured; pageLink: (address: string) => string; timeZone: string; language: string | null }) {
  const [t, all, format] = [useTranslations("audit"), useTranslations(), useFormatter()];
  const { code, state, strength, details, routes, rawId } = check;
  const proof = rawId ? measured.proofs.get(rawId) : undefined;
  const problem = state === "unknown" ? measured.material.routes.map(({ got }) => got?.problem).find(Boolean) : null;
  const shown = (key: string, value: string | number | string[]): ReactNode => {
    if (key === "blocked") return t(value ? "yes" : "no");
    if (key === "kilobytes") return t("kilobytes", { size: Number(value) });
    if (key === "of") return (value as string[]).map((one) => (one === "robots" ? t("everybody") : one)).join(", ");
    if (!Array.isArray(value)) return format.number(value as number, { useGrouping: key !== "status" });
    if (!value.length) return t("nothing");
    return (
      <ul className="grid gap-1" lang={key === "headings" ? (language ?? undefined) : undefined}>
        {value.map((one) => <li key={one}>{one}</li>)}
      </ul>
    );
  };
  // Nothing was seen of a status that never came.
  const seen = state === "good" ? [] : Object.entries(details).filter(([key, value]) => !(key === "status" && !value));
  return (
    <>
      <div className="grid justify-items-start gap-3">
        <Badge variant={markOf(check)}>{t(`state.${state}`)}</Badge>
        <p className="text-sm">{t(`checks.${code}.what`)}</p>
        <p className="text-xs text-muted-foreground">{t(`strength.${strength}`)}</p>
        {state === "access" && <p className="text-sm">{t(`missing.${code === "cloudflare_training" ? "cloudflare" : "logs"}`)}</p>}
        {problem && <p className="text-sm">{t("pageSheet.unread", { reason: reasonText(all, problem) })}</p>}
      </div>
      {seen.length > 0 && (
        <Part title={t("seen")}>
          <Facts items={seen.map(([key, value]) => ({ key, label: t(`details.${key}`), value: shown(key, value), wide: Array.isArray(value) }))} />
        </Part>
      )}
      {routes.length > 0 && (
        <Part title={t("pagesTitle")}>
          <ul className="grid gap-1.5 text-sm">
            {routes.map((address) => (
              <li key={address}>
                {/* An old address that leads elsewhere is no studied page. */}
                {measured.material.routes.some((one) => one.address === address) ? <Link href={pageLink(address)} scroll={false} className="underline underline-offset-4 [overflow-wrap:anywhere]">{address}</Link> : <span className="[overflow-wrap:anywhere]">{address}</span>}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {state === "maybe" && <Part title={t("settledTitle")}><p className="text-sm">{t(`settledBy.${SETTLED_BY[code] ?? "another_measurement"}`)}</p></Part>}
      {state !== "unknown" && state !== "access" && (
        <Part title={t("evidence")}>
          {proof ? (
            <Facts
              items={[
                { key: "tool", label: t("evidenceTool"), value: t(`tool.${proof.tool}`) },
                { key: "at", label: t("evidenceAt"), value: format.dateTime(proof.measuredAt, { dateStyle: "long", timeStyle: "short", timeZone }) },
                { key: "address", label: t("evidenceAddress"), value: `${proof.parameters.url}` },
                { key: "agent", label: t("evidenceAgent"), value: proof.parameters.agent === "browser" ? t("browser") : `${proof.parameters.agent}` },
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
