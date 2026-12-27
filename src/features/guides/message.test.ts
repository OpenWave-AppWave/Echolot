import { expect, it, vi } from "vitest";
import { CATALOG } from "./catalog";
import { blockedMessageOf, isSignInOnly, labelOf, messageOf } from "./message";
import { TEXT as en } from "./text.en";
import { TEXT as pl } from "./text.pl";
import { type Facts, type Guide, GUIDES, type GuideText } from "./types";

const facts: Facts = { address: "https://example.com", host: "example.com", account: "reader@example.iam.example.com", platform: null, behindCloudflare: false, servesPlace: false, listingFound: false };
const guide: Guide = {
  minutes: 5,
  isOwnerLink: true,
  actions: [
    { kind: "open", url: ({ host }) => `https://panel.example/?site=${host}`, button: { pl: "Ustawienia", en: "Settings" } },
    { kind: "copy", value: ({ account }) => account! },
    { kind: "do", button: { pl: "Dodaj", en: "Add" } },
    { kind: "finish" },
  ],
  sources: [],
};
const text: GuideText = { title: "Invented", gain: "", missing: "", blocked: [], steps: [{ do: "Open the panel.", see: "A list appears." }, { do: "Copy the address." }, { do: "Add the user." }, { do: "Press Connect." }] };

it("[U.14] the whole tutorial is one message: every step, link, value and both button labels", () => {
  expect(messageOf(guide, text, facts, "Hello")).toBe(
    ["Hello", '1. Open the panel.\nA list appears.\nhttps://panel.example/?site=example.com\n"Ustawienia" / "Settings"', "2. Copy the address.\nreader@example.iam.example.com", '3. Add the user.\n"Dodaj" / "Add"', "4. Press Connect."].join("\n\n"),
  );
});

it("[U.14] the short message says where to go and what the buttons are called, and no value", () => {
  expect(blockedMessageOf(guide, facts, "I do not see it")).toBe('I do not see it\nhttps://panel.example/?site=example.com\n"Ustawienia" / "Settings"\n"Dodaj" / "Add"');
});

it("[U.14] every tutorial's message holds its steps, links and labels, and no secret of the server", () => {
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com");
  const secrets = ["BETTER_AUTH_SECRET", "ENCRYPTION_KEYS", "OPENROUTER_API_KEY", "DATAFORSEO_PASSWORD", "GOOGLE_OAUTH_CLIENT_SECRET"];
  for (const name of secrets) vi.stubEnv(name, `secret-of-${name}`);
  for (const key of GUIDES)
    for (const words of [pl[key], en[key]]) {
      const message = messageOf(CATALOG[key], words, facts, "Hello");
      for (const step of words.steps) expect(message).toContain(step.do);
      for (const action of CATALOG[key].actions) {
        if (action.kind === "open") expect(message).toContain(action.url(facts));
        if ("button" in action && action.button) expect(message).toContain(labelOf(action.button));
      }
      expect(message).not.toContain("secret-of-");
    }
  vi.unstubAllEnvs();
});

it("[U.14] what the last step needs from here goes under it", () => {
  expect(messageOf(guide, text, facts, "Hello", ["File name: invented.txt", "https://app.example.com/guides"])).toContain("4. Press Connect.\nFile name: invented.txt\nhttps://app.example.com/guides");
});

it("[U.14] with no account to let in, a Google tutorial is the sign-in alone", () => {
  expect(isSignInOnly("search_console", { account: null })).toBe(true);
  expect(isSignInOnly("analytics", { account: facts.account })).toBe(false);
  expect(isSignInOnly("bing", { account: null })).toBe(false);
});
