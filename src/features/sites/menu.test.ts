import { afterEach, expect, it, vi } from "vitest";
import { dataStep, leftToConnect, siteMenu, stageOf } from "./menu";

const read = vi.hoisted(() => ({ site: {} as object, google: async (): Promise<{ state: string }[]> => [], measurements: 0 }));
vi.mock("./ui/site-parts", () => ({ sitePage: async () => ({ site: read.site }) }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work, db: { select: () => ({ from: () => ({ where: () => read.google() }) }), $count: async () => read.measurements } }));
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => void log.mockClear());

it("counts the sources a person still has to connect; the logs count by their sender, not by a stored state", () => {
  expect(leftToConnect([], false)).toBe(4);
  expect(leftToConnect(["gsc", "dataforseo"], false)).toBe(3);
  expect(leftToConnect(["gsc", "ga4", "bing"], false)).toBe(1);
  expect(leftToConnect(["gsc", "ga4", "bing"], true)).toBe(0);
});

it("setting up ends when point zero starts, and one that waits, failed or is partial has what to show", () => {
  expect([undefined, "queued", "running", "waiting", "failed", "partial", "done"].map((status) => stageOf(status as Parameters<typeof stageOf>[0]))).toEqual(["setup", "audit", "audit", "ready", "ready", "ready", "ready"]);
});

it("the data of Google: attention first, then what is not connected, then what is skipped", () => {
  expect(dataStep([])).toBeNull();
  expect(dataStep(["connected"])).toBeNull();
  expect(dataStep(["skipped", "not_connected"])).toBeNull();
  expect(dataStep(["needs_attention"])).toBe("attention");
  expect(dataStep(["skipped", "needs_attention"])).toBe("attention");
  expect(dataStep(["connected", "skipped"])).toBe("skipped");
  expect(dataStep(["skipped", "skipped"])).toBe("skipped");
  expect(dataStep(["connected", "connected"])).toBe("done");
});

it("the menu follows what is stored of the site", async () => {
  Object.assign(read, { site: { confirmedAt: new Date(), questionsApproved: true, pointZero: null }, google: async () => [{ state: "connected" }, { state: "skipped" }] });
  expect(await siteMenu("one")).toEqual({ state: { stage: "setup", isConfirmed: true, isMeasured: false, servesPlace: false }, setup: { id: "one", isConfirmed: true, data: "skipped", hasQuestions: true } });
  Object.assign(read, { site: { confirmedAt: new Date(), questionsApproved: true, pointZero: { status: "running" } }, measurements: 1 });
  expect(await siteMenu("one")).toEqual({ state: { stage: "audit", isConfirmed: true, isMeasured: true, servesPlace: false }, setup: "audit" });
  Object.assign(read, { site: { confirmedAt: new Date(), questionsApproved: true, pointZero: { status: "failed" } } });
  expect(await siteMenu("one")).toEqual({ state: { stage: "ready", isConfirmed: true, isMeasured: true, servesPlace: false }, setup: undefined });
});

it("a menu that cannot be read hides no page and says nothing about the data", async () => {
  Object.assign(read, { google: async () => { throw new TypeError("secret value"); } });
  expect(await siteMenu("one")).toEqual({});
  expect(log.mock.calls).toEqual([["menu of a site not read (TypeError)"]]);
});
