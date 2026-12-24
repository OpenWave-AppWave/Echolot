import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Badge } from "@/components/ui/badge";
import type { Check, Route } from "../checks";
import type { Measured } from "../stage";
import { SETTLED_BY } from "../codes";
import { markOf } from "./mark";

/** One check: what it means, what was seen, on which pages, and the stored answer it stands on. */
export function CheckSheet({ check, measured, pageName, pageLink, timeZone, language }: { check: Check; measured: Measured; pageName: (route: Route) => string; pageLink: (address: string) => string; timeZone: string; language: string | null }) {
  const [t, format] = [useTranslations("audit"), useFormatter()];
  const { code, state, details, routes, rawId } = check;
  const proof = rawId ? measured.proofs.get(rawId) : undefined;
  const shown = (key: string, value: string | number | string[]): ReactNode => {
    if (key === "blocked") return t(value ? "yes" : "no");
    if (key === "bingbot") return t(value ? "gate.yes" : "gate.no");
    if (key === "kilobytes" || key === "mainAt") return t("kilobytes", { size: Number(value) });
    if (key === "of") return (value as string[]).map((one) => (one === "robots" ? t("everybody") : one)).join(", ");
    if (!Array.isArray(value)) return format.number(value as number, { useGrouping: key !== "status" });
    if (!value.length) return t("nothing");
    const lines = key === "amounts" ? value.map((one) => one.toUpperCase()) : value;
    return (
      <ul className="grid gap-1" lang={key === "headings" ? (language ?? undefined) : undefined}>
        {lines.map((one) => <li key={one}>{one}</li>)}
      </ul>
    );
  };
  // Nothing was seen of a status that never came.
  const seen = state === "good" ? [] : Object.entries(details).filter(([key]) => key !== "status");
  return (
    <>
      <div className="grid justify-items-start gap-3">
        <Badge variant={markOf(check)}>{t(`state.${state}`)}</Badge>
        {(state === "good" || state === "unknown") && <p className="text-sm font-medium">{t(state === "good" ? "passed" : "open")}</p>}
        <p className="text-sm">{t(`checks.${code}.what`)}</p>
        {state === "access" && <p className="text-sm">{t(`missing.${code === "cloudflare_training" ? "cloudflare" : "logs"}`)}</p>}
      </div>
      {seen.length > 0 && (
        <Part title={t("seen")}>
          <Facts items={seen.map(([key, value]) => ({ key, label: t(`details.${key}`), value: shown(key, value), wide: Array.isArray(value) }))} />
        </Part>
      )}
      {routes.length > 0 && (
        <Part title={t("pagesTitle")}>
          <ul className="grid gap-1.5 text-sm">
            {routes.map((address) => {
              const route = measured.material.routes.find((one) => one.address === address);
              // An old address that leads elsewhere is no studied page.
              return <li key={address} className="[overflow-wrap:anywhere]">{route ? <Link href={pageLink(address)} scroll={false} className="underline underline-offset-4">{pageName(route)}</Link> : address}</li>;
            })}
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
                { key: "address", label: t("evidenceAddress"), value: `${proof.parameters.url}`, wide: true },
                ...(proof.parameters.status ? [{ key: "status", label: t("details.status"), value: `${proof.parameters.status}` }] : []),
                ...(proof.parameters.final && proof.parameters.final !== proof.parameters.url ? [{ key: "final", label: t("pageSheet.leads"), value: `${proof.parameters.final}`, wide: true }] : []),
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
