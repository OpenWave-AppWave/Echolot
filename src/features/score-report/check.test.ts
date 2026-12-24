import { expect, it } from "vitest";
import type { Recheck } from "@/features/site-audit/server";
import type { TaskReason } from "@/platform/db/schema";
import { checkedOf, lookFor } from "./check";

const HOST = "example.com";
const reason = (code: string, details: Record<string, unknown> = {}, evidence = "confirmed"): TaskReason => ({ code, stage: 3, details, evidence, tool: "t", measuredAt: "2026-12-01T00:00:00.000Z", rawResponseId: null });
const got = (states: Record<string, string>, more: Partial<Recheck> = {}): Recheck => ({ asked: "https://example.com/a", status: 200, at: new Date(), rawId: null, isAnswered: true, problem: null, offers: [], statements: [], comparedAt: new Date(), checks: Object.entries(states).map(([code, state]) => ({ code, state, strength: "strong", details: {}, routes: [], rawId: null }) as Recheck["checks"][number]), ...more });
const page = (address: string) => ({ kind: "page", address }) as const;

it("[E.5] one look reads one page, and the task closes when each of its pages was seen mended", () => {
  const task = { matter: "noindex", reasons: [reason("noindex", { routes: ["/a", "https://example.com/b"] })] };
  expect(lookFor(task, HOST, [])).toEqual(page("/a"));
  const first = checkedOf(task, page("/a"), got({ noindex: "good" }), HOST, []);
  expect(first).toMatchObject({ outcome: "seen", isDone: false, left: ["/b"], good: [{ code: "noindex", address: "/a" }] });
  expect(lookFor(task, HOST, first.good)).toEqual(page("/b"));
  expect(checkedOf(task, page("/b"), got({ noindex: "good" }), HOST, first.good)).toMatchObject({ outcome: "seen", isDone: true, left: [] });
});

it("[E.5] a flaw that was only not seen, or not asked about well, closes nothing", () => {
  const task = { matter: "title", reasons: [reason("title", { routes: ["/a"] })] };
  expect(checkedOf(task, page("/a"), got({ title: "unknown" }), HOST, [])).toMatchObject({ outcome: "unread", isDone: false, why: "shows_later", later: [{ code: "title", by: "next_measurement" }] });
  expect(checkedOf(task, page("/a"), got({ title: "good" }, { isAnswered: false, status: 503, problem: "page_broken" }), HOST, [])).toMatchObject({ outcome: "unread", isDone: false, why: "page_broken", good: [] });
  expect(checkedOf(task, page("/a"), null, HOST, [])).toMatchObject({ outcome: "unread", isDone: false, why: "site_not_read" });
});

it("[E.5] a page mended one way and broken another is not mended", () => {
  const task = { matter: "canonical", reasons: [reason("canonical_differs", { routes: ["/a"] })] };
  expect(checkedOf(task, page("/a"), got({ canonical_differs: "good", canonical: "wrong" }), HOST, [])).toMatchObject({ outcome: "still", isDone: false, still: [{ code: "canonical" }], good: [] });
});

it("[E.5] reasons that one page cannot show are named with what will show them", () => {
  const task = { matter: "dead_address", reasons: [reason("page_status", { routes: ["/a"] }), reason("broken_links", { routes: ["/a"] })] };
  expect(checkedOf(task, page("/a"), got({ page_status: "good" }), HOST, [])).toMatchObject({ outcome: "seen", isDone: true, later: [{ code: "broken_links", by: "next_measurement" }] });
  expect(lookFor({ reasons: [reason("reviews_below_median"), reason("page_elements", { proposed: ["process"] }, "hypothesis")] }, HOST, [])).toBeNull();
});

it("[E.5] a price is judged by its own service", () => {
  const task = { matter: "price_truth", reasons: [reason("price_in_data", { services: ["Naprawa"], prices: ["/a: Naprawa: 200 PLN / 250 zł"], routes: ["/a"] })] };
  const offer = (name: string, state: string) => ({ name, state, said: "200 PLN", page: "250 PLN" });
  const judged = (...offers: Recheck["offers"]) => checkedOf(task, page("/a"), got({ price_in_data: "wrong" }, { offers }), HOST, []);
  expect(judged(offer("Naprawa", "agree"), offer("Przegląd", "differs"))).toMatchObject({ outcome: "seen", isDone: true });
  expect(judged(offer("Naprawa", "differs"))).toMatchObject({ outcome: "still", still: [{ details: { prices: ["200 PLN / 250 PLN"] } }] });
  // The price left the data: that is no price that agrees.
  expect(judged(offer("Przegląd", "agree"))).toMatchObject({ outcome: "unread", why: "shows_later" });
});
