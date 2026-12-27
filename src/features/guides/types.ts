export const GUIDES = ["search_console", "analytics", "bing", "logs_server", "logs_wordpress", "cloudflare", "indexnow", "google_listing", "openrouter", "dataforseo", "google_client"] as const;
export type GuideKey = (typeof GUIDES)[number];
export const INSTANCE_GUIDES = ["openrouter", "dataforseo", "google_client"] as const satisfies GuideKey[];
export type Facts = { address: string; host: string; account: string | null; platform: "nextjs" | "wordpress" | "other" | null; behindCloudflare: boolean; servesPlace: boolean; listingFound: boolean };
export type Label = { pl: string; en: string };
export type Action =
  | { kind: "open"; url: (facts: Facts) => string; button?: Label }
  | { kind: "copy"; value: (facts: Facts) => string }
  | { kind: "do"; button?: Label } // done in the other panel
  | { kind: "finish" }; // the control passed in; always the last one
export type Guide = { minutes: number; isOwnerLink: boolean; actions: Action[]; sources: { url: string; read: string; confirmed: boolean }[] };
/** text.pl.ts and text.en.ts export Record<GuideKey, GuideText>; steps[i] belongs to actions[i]. */
export type GuideText = { title: string; gain: string; missing: string; blocked: string[]; steps: { do: string; see?: string }[] };
// catalog.ts exports CATALOG: Record<GuideKey, Guide>
