import { expect, it } from "vitest";
import { type Recheck } from "@/features/site-audit/server";
import type { PlaceSeen, TaskReason } from "@/platform/db/schema";
import { checkedOf } from "./check";
import { linkReasons } from "./links";
import { placeOf, proposalsOf } from "./proposals";

const HOST = "kowalski.example";
const at = "2026-12-10T05:00:00.000Z";
const seen = (page: PlaceSeen, more: object = {}) => ({ isPaid: false, state: "todo" as const, checked: { at, pages: [page] }, ...more });
const dead = (to: string, url = "https://portal.example/a") => seen({ url, outcome: "dead_link", to, kinds: [] });
const reasons = (...places: ReturnType<typeof seen>[]) => linkReasons(places, (url) => placeOf(url, HOST));
const proposed = (...places: ReturnType<typeof seen>[]) =>
  proposalsOf({ findings: [{ code: "page_status", stage: 3, strength: "strong", receiver: "task", details: { routes: ["/stara"] }, evidence: "confirmed", tool: "read_website", measuredAt: new Date(at), rawResponseId: null, confirmedBy: null }], symptoms: [], topics: [], links: reasons(...places) }, { host: HOST, services: [], pageIds: new Map(), at: new Date(at) });

it("[N.5] an address of ours that others link to and that does not work joins the one task of that address", () => {
  const found = proposed(dead(`https://${HOST}/stara`), dead(`https://${HOST}/stara`, "https://gazeta.example/b"), dead(`https://${HOST}/inna`));
  expect(found.map(({ matter, place, reasons: of }) => [matter, place, of.map(({ code, details }) => [code, details.count])])).toEqual([
    ["dead_address", "/stara", [["page_status", undefined], ["linked_dead", 2]]],
    ["dead_address", "/inna", [["linked_dead", 1]]],
  ]);
});

it("[N.5] all paid links without a mark are one task, and it leaves with the last of them", () => {
  const paid = (...kinds: "sponsored"[]) => seen({ url: "https://portal.example/a", outcome: "link", to: `https://${HOST}/`, kinds }, { isPaid: true, state: "linked" });
  expect(proposed(paid(), paid()).filter(({ matter }) => matter === "paid_links")).toMatchObject([{ place: "", reasons: [{ code: "paid_link_plain", details: { count: 2 } }] }]);
  expect(reasons(paid("sponsored"))).toEqual([]);
});

it("[N.5] the look at the address ends the task once it opens, also through a redirect, and not when it leads away", () => {
  const reason = { code: "linked_dead", stage: null, evidence: "confirmed", tool: "link_check", measuredAt: at, rawResponseId: null, details: { routes: ["/stara"], count: 1 } } as TaskReason;
  const look = (status: number, problem: Recheck["problem"] = null) =>
    checkedOf({ matter: "dead_address", reasons: [reason] }, { kind: "page", address: "/stara" }, { checks: [], offers: [], statements: [], status, problem, isAnswered: true, at: new Date(at), comparedAt: new Date(at), asked: `https://${HOST}/stara`, rawId: null } as unknown as Recheck, HOST, []).outcome;
  expect([look(200), look(200, "page_moved"), look(404), look(410), look(500), look(200, "website_address_refused")]).toEqual(["seen", "seen", "still", "still", "unread", "unread"]);
});
