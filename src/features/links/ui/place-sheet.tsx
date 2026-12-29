import { Facts } from "@/components/facts";
import type { PlaceReason, PlaceSeen } from "@/platform/db/schema";
import { AddressSheet } from "@/platform/shell/address-sheet";
import type { Shown } from "../view";
import { type Words, whyOf } from "./links";
import { PlaceForm } from "./place-form";

/** The pages a reason rests on. */
const pagesOf = (reason: PlaceReason): { url: string; text: string }[] =>
  reason.code === "dead" ? reason.pages.map(({ url }) => ({ url, text: url }))
  : reason.code === "mention" ? reason.pages.map(({ url, title }) => ({ url, text: title ?? url }))
  : reason.code === "cited" ? reason.urls.map((url) => ({ url, text: url }))
  : reason.code === "press" ? [{ url: reason.url, text: reason.title ?? reason.url }]
  : [];

function sawOf(seen: PlaceSeen, { t }: Words) {
  if (seen.outcome === "link") return seen.kinds.length ? t("links.saw.linkOf", { kinds: seen.kinds.join(", ") }) : t("links.saw.link");
  if (seen.outcome === "dead_link") return t("links.saw.dead", { address: seen.to });
  if (seen.outcome === "no_link") return t(seen.names ? "links.saw.named" : "links.saw.nothing");
  if (seen.outcome === "missing") return t("links.saw.missing");
  const why = seen.outcome === "unread" && `links.unread.${seen.why}`;
  return t("links.saw.unread", { why: t(why && t.has(why) ? why : "links.unread.other") });
}

/** One website: why it matters, what our visits saw there, the message to send and what was done. */
export function PlaceSheet({ siteId, one, isLooking, language, back, words }: { siteId: string; one: Shown; isLooking: boolean; language: string | null; back: string; words: Words }) {
  const { t, day, outward } = words;
  // A reason that our visit did not confirm is still the reason why somebody took the place up.
  const reasons = one.standing.length ? one.standing : one.reasons;
  return (
    <AddressSheet key={one.id} id={`place-${one.id}`} list="places-list" name={one.host} title={one.host} about={t("links.sheet.about")} back={back}>
      <section className="grid min-w-0 gap-3 text-sm">
        <h3 className="font-medium">{t("links.sheet.why")}</h3>
        {!reasons.length && <p className="text-text-secondary">{t("links.noReason")}</p>}
        <ul className="grid gap-3">
          {reasons.map((reason) => (
            <li key={reason.code} className="grid min-w-0 gap-1">
              <span>{whyOf(reason, words)}</span>
              {pagesOf(reason).map(({ url, text }) => <span key={url} className="line-clamp-2 [overflow-wrap:anywhere]">{outward(url, text)}</span>)}
              <span className="text-xs text-muted-foreground">{day(reason.at)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="grid min-w-0 gap-2 text-sm" data-testid="place-seen">
        <h3 className="font-medium">{t("links.sheet.seen")}</h3>
        {one.checked ? (
          <>
            <ul className="grid gap-2">{one.checked.pages.map((seen) => <li key={seen.url} className="grid min-w-0 [overflow-wrap:anywhere]">{outward(seen.url, seen.url)}<span className="text-text-secondary">{sawOf(seen, words)}</span></li>)}</ul>
            <p className="text-xs text-muted-foreground">{t("links.checkedOn", { when: day(one.checked.at) })}</p>
          </>
        ) : <p className="text-text-secondary">{t(one.canLook ? "links.sheet.notSeen" : "links.sheet.noPage")}</p>}
      </section>
      {one.state !== "todo" && <Facts items={[{ key: "state", label: t("links.sheet.state"), value: <>{t(`links.states.${one.state}`)}<span className="block text-xs text-muted-foreground">{one.by ? t("links.sheet.saidBy", { name: one.by, when: day(one.changedAt) }) : t("links.sheet.sawOn", { when: day(one.changedAt) })}</span></>, wide: true }]} />}
      <PlaceForm siteId={siteId} place={{ id: one.id, state: one.state, dropReason: one.dropReason, note: one.note, nextOn: one.nextOn, pageUrl: one.pageUrl, isPaid: one.isPaid, isPlain: one.isPlain, draft: one.draft, written: one.written }} canLook={one.canLook && !isLooking} language={language === "pl" ? "pl" : "en"} />
    </AddressSheet>
  );
}
