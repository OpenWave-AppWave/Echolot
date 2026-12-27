import { callbackAddress } from "@/platform/providers/google";
import type { Action, Guide, GuideKey, Label } from "./types";

// The tutorials without their words (text.pl.ts, text.en.ts). Every address and label of a foreign panel was read on the
// date of its source. `confirmed: false`: a Polish or English name of that panel could not be read there, so the words
// describe the place instead.

const READ = "2026-12-27";
const source = (url: string, confirmed = true) => ({ url, read: READ, confirmed });

const open = (url: string, button?: Label): Action => ({ kind: "open", url: () => url, button });
const copy = (value: Extract<Action, { kind: "copy" }>["value"]): Action => ({ kind: "copy", value });
const act = (button?: Label): Action => ({ kind: "do", button });
const finish: Action = { kind: "finish" };
/** A panel with no Polish interface, or a label it does not translate. */
const same = (label: string): Label => ({ pl: label, en: label });

/** Empty when the app has no service account: the renderer then leaves this and the other address steps out. */
const account = copy((facts) => facts.account ?? "");

export const CATALOG: Record<GuideKey, Guide> = {
  search_console: {
    minutes: 5,
    isOwnerLink: true,
    actions: [
      account,
      open("https://search.google.com/search-console/users", { pl: "Dodaj użytkownika", en: "Add user" }),
      act({ pl: "Użytkownik z ograniczonym dostępem", en: "Restricted user" }),
      finish,
    ],
    sources: [source("https://support.google.com/webmasters/answer/7687615?hl=pl"), source("https://support.google.com/webmasters/answer/7687615?hl=en"), source("https://support.google.com/webmasters/answer/2453966?hl=en")],
  },
  analytics: {
    minutes: 5,
    isOwnerLink: true,
    actions: [account, open("https://analytics.google.com/analytics/web/"), act({ pl: "Dodaj użytkowników", en: "Add users" }), act({ pl: "Przeglądający", en: "Viewer" }), finish],
    sources: [source("https://support.google.com/analytics/answer/9305788?hl=pl"), source("https://support.google.com/analytics/answer/9305788?hl=en"), source("https://support.google.com/analytics/answer/9305587?hl=pl")],
  },
  bing: {
    minutes: 5,
    isOwnerLink: true,
    actions: [open("https://www.bing.com/webmasters/"), act(), act(), finish],
    sources: [source("https://learn.microsoft.com/en-us/bingwebmaster/getting-access", false), source("https://blogs.bing.com/webmaster/2019/9/Import-sites-from-Search-Console-to-Bing-Webmaster-Tools/", false)],
  },
  logs_server: {
    minutes: 15,
    isOwnerLink: false,
    actions: [act(), act(), finish],
    // Our own guide: the steps happen on the person's own server, not in a foreign panel.
    sources: [source("https://github.com/OpenWave-AppWave/Echolot/blob/main/docs/guides/server-logs.md")],
  },
  logs_wordpress: {
    minutes: 10,
    isOwnerLink: false,
    actions: [act(), act(), finish],
    sources: [source("https://docs.cpanel.net/cpanel/metrics/raw-access/", false), source("https://docs.plesk.com/en-US/obsidian/administrator-guide/website-management/customer-account-administration/log-files.65210/", false)],
  },
  cloudflare: {
    minutes: 5,
    isOwnerLink: false,
    actions: [
      open("https://dash.cloudflare.com/?to=/:account/:zone/security/settings"),
      act(same("AI Crawler and Agent access policies")),
      act(same("Allow (do not block)")),
      finish,
    ],
    sources: [
      source("https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/"),
      // The dashboard has no Polish.
      source("https://developers.cloudflare.com/cloudflare-one/faq/general-faq/"),
      source("https://developers.cloudflare.com/fundamentals/manage-members/roles/"),
    ],
  },
  indexnow: {
    minutes: 10,
    isOwnerLink: false,
    actions: [act(), finish],
    sources: [source("https://www.indexnow.org/documentation"), source("https://developers.cloudflare.com/cache/advanced-configuration/crawler-hints/")],
  },
  google_listing: {
    minutes: 5,
    isOwnerLink: false,
    actions: [copy((facts) => facts.address), open("https://business.google.com/", { pl: "Edytuj profil", en: "Edit profile" }), act({ pl: "Zapisz", en: "Save" }), finish],
    sources: [source("https://support.google.com/business/answer/3039617?hl=pl"), source("https://support.google.com/business/answer/3039617?hl=en")],
  },
  openrouter: {
    minutes: 5,
    isOwnerLink: false,
    actions: [open("https://openrouter.ai/settings/keys", same("Create")), act(same("Credit limit")), act(), finish],
    // shortcut: the panel is taken to be English only, no page says so.
    sources: [source("https://learn.openrouter.ai/courses/first-request/create-an-api-key", false), source("https://openrouter.ai/docs/api_reference/authentication", false)],
  },
  dataforseo: {
    minutes: 5,
    isOwnerLink: false,
    actions: [open("https://app.dataforseo.com/api-access"), act(same("Send by e-mail")), finish],
    // shortcut: the panel is taken to be English only, no page says so.
    sources: [source("https://docs.dataforseo.com/v3/auth/", false), source("https://dataforseo.com/help-center/account-and-api-key-security", false)],
  },
  google_client: {
    minutes: 10,
    isOwnerLink: false,
    actions: [copy(() => callbackAddress()), open("https://console.developers.google.com/auth/clients"), open("https://console.developers.google.com/auth/audience"), finish],
    // The console's Polish names are on no help page.
    sources: [
      source("https://support.google.com/cloud/answer/15549257?hl=en", false),
      source("https://support.google.com/cloud/answer/15549945?hl=en", false),
      source("https://developers.google.com/workspace/guides/create-credentials", false),
      source("https://developers.google.com/workspace/guides/configure-oauth-consent", false),
      source("https://developers.google.com/identity/protocols/oauth2"),
    ],
  },
};
