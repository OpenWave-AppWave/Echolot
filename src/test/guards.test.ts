import { build } from "esbuild";
import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ENDPOINTS } from "@/platform/providers/dataforseo/endpoints";

const read = (pattern: string) => globSync(pattern).map((file) => ({ file, text: readFileSync(file, "utf8") }));

/** Actions open to visitors, each with the reason in its comment ("Public: ..."). */
const PUBLIC = ["acceptInviteAction", "requestResetAction", "resetPasswordAction", "setLocaleAction"];
/** Actions for whoever holds a connect link: `withLink` limits the tries and asks about the token. */
const WITH_LINK = ["checkByLinkAction", "chooseByLinkAction", "connectBingByLinkAction", "finishByLinkAction", "signInByLinkAction"];

it("every server action checks the member first, or is one of the few public ones", () => {
  const actions = read("src/**/*.{ts,tsx}")
    .filter(({ text }) => /^"use server";/.test(text))
    .flatMap(({ file, text }) => {
      expect(text, `${file} exports an action that this test cannot read`).not.toMatch(/export (const|default|\{|\*)/);
      return [...text.matchAll(/((?:\/\*\*(?:(?!\*\/)[^])*\*\/\n)?)export async function (\w+)[^]*?\n\}/g)].map(([source, comment, name]) => ({ source, comment, name }));
    });
  expect(actions.length).toBeGreaterThan(15);
  const open = actions.filter(({ source }) => !/^ {2}(?:const [^=]+ = )?await require(?:Member|Admin|MemberChoosingPassword)\(\)|= signedIn\(await require(?:Member|Admin|MemberChoosingPassword)\(\)\)/m.test(source));
  expect(open.map(({ name }) => name).sort()).toEqual([...PUBLIC, ...WITH_LINK].sort());
  for (const { name, comment } of open) expect(comment, name).toMatch(/Public:/);
  for (const { name, source } of open.filter(({ name }) => WITH_LINK.includes(name))) expect(source, name).toMatch(/^ {2}return withLink(<[^(]+>)?\(token, /m);
});

it("every page inside the frame checks the member itself: a layout does not run again on navigation", () => {
  const pages = read("src/app/(app)/**/page.tsx");
  expect(pages.length).toBeGreaterThan(3);
  for (const { file, text } of pages) expect(text, file).toMatch(/await require(Member|Admin)\(\)/);
});

const source = read("src/**/*.{ts,tsx,cjs}").filter(({ file }) => !/\.test\.ts$|^src\/test\//.test(file));
/** `live.tsx` and `send.ts` ask the app itself; `targets.ts` only checks an address; `snippets.ts` holds code for the measured website, which runs there. */
const NETWORK = ["src/features/bot-logs/send.ts", "src/features/bot-logs/snippets.ts", "src/features/sites/ui/live.tsx", "src/platform/net/limit-requests.cjs", "src/platform/net/net-guard.ts", "src/platform/net/read-website.ts", "src/platform/providers/dataforseo/targets.ts", "src/platform/providers/http.ts", "src/platform/providers/mail/connection.ts"];

it.each([
  ["[R.4]", "dataforseo", "api.dataforseo.com"],
  ["[L.1]", "openrouter", "https://openrouter.ai\""],
  ["[F1.2]", "bing", "ssl.bing.com"],
  ["[F8.3]", "indexnow", "api.indexnow.org"],
  ["[W2.6]", "bot-addresses", "openai.com/gptbot.json"],
])("%s nothing outside its door calls %s or reaches past the door", (_, name, address) => {
  const DOOR = `src/platform/providers/${name}/`;
  const outside = source.filter(({ file }) => !file.startsWith(DOOR));
  for (const { file, text } of outside) {
    expect(text, file).not.toContain(address);
    expect(text, `${file} must import the folder, not a file in it`).not.toMatch(new RegExp(`providers/${name}/`));
  }
  expect(source.filter(({ text }) => text.includes(address)).map(({ file }) => file)).toEqual([`${DOOR}http.ts`]);
});

it("[K.1] nothing outside its door calls Google or reaches past the door, and the door asks only to read", () => {
  const DOOR = "src/platform/providers/google/";
  for (const { file, text } of source.filter(({ file }) => !file.startsWith(DOOR))) {
    expect(text, file).not.toMatch(/googleapis\.com|accounts\.google\.com/);
    expect(text, `${file} must import the folder, not a file in it`).not.toMatch(/providers\/google\//);
  }
  const inside = source.filter(({ file }) => file.startsWith(DOOR));
  expect(inside.filter(({ text }) => /https:\/\/[\w.]*(googleapis|accounts\.google)/.test(text.replaceAll("https://www.googleapis.com/auth/", ""))).map(({ file }) => file)).toEqual([`${DOOR}http.ts`]);
  const all = inside.map(({ text }) => text).join("\n");
  expect([...all.matchAll(/googleapis\.com\/auth\/([\w.]+)/g)].map(([, scope]) => scope).sort()).toEqual(["analytics.readonly", "webmasters.readonly"]);
  // One POST is for a token, the other for the three reports that only read.
  expect(all.match(/method: "(?:POST|PUT|PATCH|DELETE)"/g)).toEqual(['method: "POST"', 'method: "POST"']);
  expect([...all.matchAll(/await query\("\w+", [`"]([^`"]+)[`"]/g)].map(([, path]) => path.replace(/.*\}/, "")).sort()).toEqual(["/searchAnalytics/query", "/v1/urlInspection/index:inspect", ":runReport"]);
});

it("only the doors use what talks to a provider's host", () => {
  const users = source.filter(({ text }) => /\bexchange\b.*from "@\/platform\/providers\/http"/.test(text)).map(({ file }) => file);
  expect(users.sort()).toEqual(["src/platform/providers/bing/http.ts", "src/platform/providers/bot-addresses/http.ts", "src/platform/providers/dataforseo/http.ts", "src/platform/providers/google/http.ts", "src/platform/providers/indexnow/http.ts", "src/platform/providers/openrouter/http.ts"]);
});

it("[L.1] the question to a model is put together in one place, which stays behind the door", () => {
  const door = readFileSync("src/platform/providers/openrouter/index.ts", "utf8");
  expect(door).not.toMatch(/buildRequest|postQuestion/);
  expect(source.filter(({ text }) => text.includes("chat/completions")).map(({ file }) => file)).toEqual(["src/platform/providers/openrouter/http.ts"]);
});

it("only these files open a connection; a new one is a decision", () => {
  const network = source.filter(({ text }) => /\bfetch\(|from "(?:node:)?(?:https?|http2|net|tls|dgram|undici)"|require\("(?:node:)?https?"\)|import\("(?:node:)?https?"\)|from "nodemailer"/.test(text)).map(({ file }) => file);
  expect(network.sort()).toEqual(NETWORK);
});

it("every endpoint names its documentation and has an answer in the fake provider", () => {
  const names = Object.keys(ENDPOINTS);
  expect(globSync("src/test/dataforseo/fixtures/*.json").map((file) => file.replace(/^.*\/|\.json$/g, "")).sort()).toEqual(names.sort());
  for (const [name, { doc }] of Object.entries(ENDPOINTS)) expect(doc, name).toMatch(/^https:\/\/docs\.dataforseo\.com\/v3\//);
});

it("the worker starts without sign-in: it has no secret of a session, and sign-in refuses to load without one", async () => {
  const { metafile } = await build({ entryPoints: ["src/worker/index.ts"], bundle: true, write: false, metafile: true, platform: "node", packages: "external", format: "esm", outfile: "worker.mjs", logLevel: "silent" });
  expect(Object.keys(metafile.inputs)).not.toContain("src/platform/auth/auth.ts");
});
