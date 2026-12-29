import { describe, expect, it } from "vitest";
import type { TaskReason } from "@/platform/db/schema";
import { evidenceHref, pagesOf, panelOf } from "./where";

const reason = (code: string, details: Record<string, unknown> = {}, evidence = "confirmed") => ({ code, stage: 3, details, evidence, tool: null, measuredAt: "2026-12-24T10:00:00.000Z", rawResponseId: null }) as TaskReason;

describe("the pages of a task", () => {
  it("are the pages of this website alone, each once", () => {
    const routes = ["/oferta", "https://example.com/cennik", "https://elsewhere.example/a", "//elsewhere.example/b", "/\\elsewhere.example/c", "javascript:alert(1)", 7];
    const sides = [{ value: "1", address: "/oferta" }, { value: "2", address: null }, null];
    expect(pagesOf({ place: "Naprawa", reasons: [reason("price_differs", { routes, sides })] }, "example.com")).toEqual([
      { address: "/oferta", url: "https://example.com/oferta" },
      { address: "/cennik", url: "https://example.com/cennik" },
    ]);
    expect(pagesOf({ place: "/", reasons: [] }, "example.com")).toEqual([{ address: "/", url: "https://example.com/" }]);
  });
});

describe("the panel of a task", () => {
  const site = { host: "example.com", basePath: "/pl", platform: "other" };
  const task = (matter: string, area = "technical", place = "") => ({ matter, area, place, reasons: [] });
  it("is Search Console at the address, its home without a property, and Bing, for a page to read again", () => {
    const [gsc, bing] = panelOf(task("reindex", "technical", "/oferta"), site, "sc-domain:example.com");
    expect(gsc).toEqual({ key: "gsc", href: "https://search.google.com/search-console/inspect?resource_id=sc-domain%3Aexample.com&id=https%3A%2F%2Fexample.com%2Foferta" });
    expect(bing).toEqual({ key: "bing", href: "https://www.bing.com/webmasters/" });
    expect(panelOf(task("reindex"), site, "p")[0].href).toContain("id=https%3A%2F%2Fexample.com%2Fpl%2F");
    expect(panelOf(task("reindex"), site, null)[0].href).toBe("https://search.google.com/search-console");
  });
  it("is the one of the listing, or of WordPress for a change on such a website", () => {
    const wordpress = { ...site, platform: "wordpress" };
    const keys = (matter: string, area?: string) => panelOf(task(matter, area), wordpress, null).map(({ key }) => key);
    expect(keys("reviews", "off_site")).toEqual(["business"]);
    expect(keys("bing_page")).toEqual(["bing"]);
    expect(keys("title", "content")).toEqual(["wordpress"]);
    expect(panelOf(task("title"), wordpress, null)[0].href).toBe("https://example.com/wp-admin/");
    expect(panelOf(task("title"), site, null)).toEqual([]);
  });
});

it("the proof leads to the screen that shows it", () => {
  const href = (place: string, ...reasons: TaskReason[]) => evidenceHref("s", { id: "t", place, reasons }, "example.com");
  expect(href("", reason("facts_old"))).toBe("/sites/s/ai");
  expect(href("", reason("question_unanswered"))).toBe("/sites/s/questions");
  expect(href("Naprawa", reason("price_differs"))).toBe("/sites/s/facts");
  expect(href("", reason("phrases_low"))).toBe("/sites/s/google");
  for (const code of ["rival_text", "rival_price", "rival_term", "rivals_reviews_faster"]) expect(href("", reason(code, { firms: 2 })), code).toBe("/sites/s/competitors");
  // Nothing in the app shows a listing or its reviews, so no link promises it.
  for (const code of ["contact_differs", "contact_spelling"]) expect(href("/oferta", reason(code)), code).toBeNull();
  for (const code of ["listing_missing", "listing_twice", "listing_fields", "reviews_below_median", "reviews_unanswered", "reviews_unanswered_low"]) expect(href("/oferta", reason(code)), code).toMatch(/\/listing$/);
  expect(href("/oferta", reason("title"))).toBe("/sites/s/tasks/t?page=%2Foferta");
  expect(href("", reason("title"))).toBeNull();
  // The reason with a number leads, and a measured one before a guess.
  expect(href("", reason("title"), reason("phrases_low", { ten: 0, read: 18 }))).toBe("/sites/s/google");
});
