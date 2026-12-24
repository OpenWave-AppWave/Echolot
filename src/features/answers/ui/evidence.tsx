import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { LinkChip } from "@/components/link-chip";
import { money } from "@/lib/metrics";
import { reasonText } from "@/platform/providers/reasons";
import type { OneAnswer } from "../reports";

/** What an answer says, word for word, and everything that shows where it comes from. All of it is a stranger's text. */
export function Evidence({ answer, timeZone }: { answer: OneAnswer; timeZone: string }) {
  const [all, t, format, locale] = [useTranslations(), useTranslations("answers"), useFormatter(), useLocale()];
  const { country, city, state, basis, sources, queries, businesses } = answer;
  const countryName = country && (new Intl.DisplayNames(locale, { type: "region" }).of(country) ?? country);
  const cited = sources.filter((one) => one.cited);
  const found = sources.filter((one) => !one.cited);
  return (
    <>
      <div className="grid gap-0.5 text-sm">
        <p className="font-medium">{state === "error" ? t("state.error", { reason: reasonText(all, answer.reason) }) : state === "none" ? t("state.none") : t(`basis.${basis!}`)}</p>
        <p className="text-text-secondary">{t(`origin.${answer.origin}`)}</p>
      </div>
      {state !== "none" && (
        <Part title={t("text")}>
          {answer.text ? <div lang={answer.language} className="surface-panel px-4 py-3 text-sm leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]">{answer.text}</div> : <p className="text-sm text-text-secondary">{t("noText")}</p>}
        </Part>
      )}
      <Links title={t("cited", { count: cited.length })} links={cited} newTab={all("register.newTab")} />
      <Links title={t("found", { count: found.length })} links={found} newTab={all("register.newTab")} />
      {businesses.length > 0 && (
        <Part title={t("businesses")}>
          <ul className="grid gap-1.5 text-sm">
            {businesses.map(({ title, rating, votes }, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">{title}{rating !== null && votes !== null && <span className="text-text-secondary"> {t("rating", { value: rating, votes })}</span>}</li>
            ))}
          </ul>
        </Part>
      )}
      {queries.length > 0 && (
        <Part title={t("searches")}>
          <ul className="grid gap-1.5 text-sm">{queries.map((query, i) => <li key={i} className="[overflow-wrap:anywhere]">{query}</li>)}</ul>
        </Part>
      )}
      <Facts
        items={[
          { key: "at", label: t("answeredAt"), value: format.dateTime(answer.answeredAt, { dateStyle: "long", timeStyle: "short", timeZone }) },
          { key: "place", label: t("place"), value: countryName ? (city ? `${city}, ${countryName}` : t("country", { country: countryName })) : t("noPlace") },
          { key: "language", label: t("language"), value: new Intl.DisplayNames(locale, { type: "language" }).of(answer.language) ?? answer.language },
          { key: "model", label: t("model"), value: answer.model ?? t("modelUnknown") },
          ...(answer.cost ? [{ key: "cost", label: t("cost"), value: money(format, Number(answer.cost)) }] : []),
        ]}
      />
    </>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

function Links({ title, links, newTab }: { title: string; links: OneAnswer["sources"]; newTab: string }) {
  if (!links.length) return null;
  return (
    <Part title={title}>
      <ol className="grid gap-2.5">
        {links.map(({ position, url, title: name }) => (
          <li key={position} className="grid min-w-0 justify-items-start gap-1 text-sm">
            {name && <span className="[overflow-wrap:anywhere]">{name}</span>}
            <LinkChip href={url} newTab={newTab}>{url}</LinkChip>
          </li>
        ))}
      </ol>
    </Part>
  );
}
