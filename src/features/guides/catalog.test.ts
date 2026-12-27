import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CATALOG } from "./catalog";
import { TEXT as en } from "./text.en";
import { TEXT as pl } from "./text.pl";
import { type Facts, GUIDES, INSTANCE_GUIDES } from "./types";

const facts: Facts = { address: "https://example.com/", host: "example.com", account: "reader@example.iam.gserviceaccount.com", platform: "wordpress", behindCloudflare: true, servesPlace: true, listingFound: false };
const words = (text: string) => text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
const sentences = (text: string) => text.split(/[.?!](?:\s+|$)/).filter((part) => part.trim()).length;

beforeAll(() => vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com"));
afterAll(() => vi.unstubAllEnvs());

describe("tutorials", () => {
  it("[U.15] has every tutorial in the catalog and in both languages, and no other", () => {
    for (const all of [CATALOG, pl, en]) expect(Object.keys(all).sort()).toEqual([...GUIDES].sort());
    for (const key of INSTANCE_GUIDES) expect(CATALOG[key].isOwnerLink).toBe(false);
  });

  it.each(GUIDES)("[U.15] %s is short, ends here and has its words", (key) => {
    const { actions, sources } = CATALOG[key];
    expect(actions.length).toBeLessThanOrEqual(5);
    expect(actions.map(({ kind }) => kind).indexOf("finish")).toBe(actions.length - 1);
    for (const text of [pl[key], en[key]]) {
      expect(text.steps).toHaveLength(actions.length);
      expect(text.blocked.length).toBeGreaterThanOrEqual(2);
      expect(text.blocked.length).toBeLessThanOrEqual(3);
      for (const step of text.steps) expect(words(`${step.do} ${step.see ?? ""}`)).toBeLessThanOrEqual(40);
      for (const part of [text.title, text.gain, text.missing, ...text.blocked, ...text.steps.flatMap((step) => [step.do, step.see ?? ""])]) expect(sentences(part), part).toBeLessThanOrEqual(2);
    }
    for (const action of actions) {
      if (action.kind === "open") expect(new URL(action.url(facts)).protocol).toBe("https:");
      if (action.kind === "copy") expect(action.value(facts)).toBeTruthy();
      if ((action.kind === "open" || action.kind === "do") && action.button) expect(action.button.pl && action.button.en).toBeTruthy();
    }
    expect(sources.length).toBeGreaterThan(0);
    for (const { url, read } of sources) expect([new URL(url).protocol, read]).toEqual(["https:", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
  });

  it("copies the redirect address of this app", () => {
    const [first] = CATALOG.google_client.actions;
    expect(first.kind === "copy" && first.value(facts)).toBe("https://app.example.com/api/google/callback");
  });
});
