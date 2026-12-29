import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Rows } from "@/platform/shell/rows";
import type { FirmSheet as Sheet } from "../server";
import { hostsOf } from "../types";
import { wordsOf } from "./words";

const LISTED = 10;
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="grid min-w-0 gap-2 text-sm"><h3 className="font-medium">{title}</h3>{children}</section>;

/** All that is stored of one competitor, each part with its day. What was not read says so. */
export async function FirmSheet({ siteId, zone, sheet: { firm, reading, traffic, onPhrases } }: { siteId: string; zone: string; sheet: Sheet }) {
  const { t, format, day, outward } = await wordsOf(zone);
  const { site, pages, ads, posts, news, clean, addresses, problems, seen } = reading;
  const missing = (part: string) => <p className="text-text-secondary">{t(`competitors.why.${problems[part] === "module_inactive" ? "no_access" : problems[part] === "no_listing" ? "no_listing" : problems[part] ? "not_read" : !firm.host && (part === "ads" || part === "clean") ? "no_website" : "not_measured"}`)}</p>;
  const count = ({ count: value, isWhole }: { count: number; isWhole: boolean }) => (isWhole ? format.number(value) : t("competitors.atLeast", { count: value }));
  const list = (items: { key: string; url: string | null; text: string; at?: string | null }[]) => (
    <>
      <ul className="grid gap-1.5">{items.slice(0, LISTED).map(({ key, url, text, at }) => <li key={key} className="[overflow-wrap:anywhere]"><span className="line-clamp-2">{outward(url, text)}</span>{at && <span className="block text-xs text-muted-foreground">{day(at)}</span>}</li>)}</ul>
      {items.length > LISTED && <p className="text-xs text-muted-foreground">{t("figure.shown", { shown: LISTED, total: items.length })}</p>}
    </>
  );
  return (
    <AddressSheet key={firm.id} id={`firm-${firm.id}`} list="competitors-table" name={firm.name} title={firm.name} about={t("competitors.sheet.about")} back={`/sites/${siteId}/competitors`}>
      <Facts items={[{ key: "sites", label: t("competitors.sheet.websites"), value: hostsOf(firm).join(", ") || t("competitors.why.no_website"), wide: true }, { key: "since", label: t("competitors.sheet.since"), value: day(firm.since) }]} />
      <Part title={t("competitors.sheet.pages")}>
        {pages.length ? list(pages.map(({ url, title }) => ({ key: url, url, text: title ?? url }))) : <p className="text-text-secondary">{t(`competitors.sheet.site.${site === "read" ? "silent" : site}`)}</p>}
        {site !== "none" && site !== "refused" && <p className="text-xs text-muted-foreground">{!addresses ? t("competitors.sheet.noSitemap") : t(addresses.isWhole ? "competitors.sheet.sitemap" : "competitors.sheet.sitemapCut", { count: addresses.list.length })}</p>}
        {!addresses && seen && seen.length > 0 && <>
          <p>{t("competitors.sheet.seen")}</p>
          {list(seen.map((url) => ({ key: url, url, text: url })))}
        </>}
      </Part>
      <Part title={t("competitors.sheet.ads")}>{!ads ? missing("ads") : <p>{ads.count ? t("competitors.sheet.adsSeen", { count: count(ads), when: day(ads.at) }) : t("competitors.sheet.noAds", { when: day(ads.at) })} {ads.count > 0 && ads.first && t("competitors.sheet.adsFirst", { when: day(ads.first) })}</p>}
        {onPhrases && <p>{t("competitors.sheet.adsPhrases", onPhrases)}</p>}
        <p className="text-xs text-muted-foreground">{t("metrics.rival_ads.what")}</p>
      </Part>
      <Part title={t("competitors.sheet.posts")}>{!posts ? missing("posts") : posts.list.length ? list(posts.list.map(({ at, url, text }, i) => ({ key: `${i}`, url, at, text: text ?? t("competitors.sheet.noText") }))) : <p className="text-text-secondary">{t("competitors.sheet.noPosts", { when: day(posts.at) })}</p>}</Part>
      <Part title={t("competitors.sheet.press")}>{!news ? missing("news") : news.list.length ? list(news.list.map(({ at, url, title }) => ({ key: url, url, at, text: title }))) : <p className="text-text-secondary">{t("competitors.sheet.noPress", { when: day(news.at) })}</p>}</Part>
      <Part title={t("competitors.sheet.links")}>
        {!clean ? missing("clean") : <p>{t("competitors.sheet.linksSeen", { count: count(clean), when: day(clean.at) })}</p>}
        {clean?.hosts && clean.hosts.length > 0 && list(clean.hosts.map((host) => ({ key: host, url: `https://${host}/`, text: host })))}
        {firm.alsoHosts.length > 0 && <p className="text-xs text-muted-foreground">{t("competitors.sheet.linksOfMain", { host: firm.host! })}</p>}
      </Part>
      {traffic ? <Rows label={t("competitors.sheet.traffic")} head={[t("competitors.sheet.month"), t("competitors.sheet.visits")]} empty={t("audit.noData")} rows={traffic.slice(-12).map(({ month, visits }) => ({ key: month, cells: [format.dateTime(new Date(`${month.slice(0, 7)}-15T12:00:00Z`), { month: "long", year: "numeric" }), visits === null ? t("audit.noData") : format.number(visits)] }))} note={<p className="text-xs text-muted-foreground">{t("competitors.sheet.trafficHelp")}</p>} /> : <Part title={t("competitors.sheet.traffic")}><p className="text-text-secondary">{t("audit.noData")}</p></Part>}
      <p className="text-sm text-text-secondary">{t("competitors.notRead")}</p>
    </AddressSheet>
  );
}
