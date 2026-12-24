import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Platform } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { askNow, placesOf } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";
import type { Plan } from "./platforms";

type ListName = "gemini_places" | "chatgpt_languages" | "gemini_languages" | "ai_mode_languages" | "chatgpt_models" | "gemini_models" | "claude_models" | "perplexity_models";

const PLACE = z.looseObject({ location_code: z.int() });
const LANGUAGE = z.looseObject({ language_code: z.string() });
const MODEL = z.looseObject({ model_name: z.string(), web_search_supported: z.boolean().nullish(), task_post_supported: z.boolean().nullish() });
type Model = z.infer<typeof MODEL>;

// https://docs.dataforseo.com/v3/ai_optimization/claude/llm_responses/task_post/, read on 2026-12-24. There is no list to ask for.
const CLAUDE_COUNTRIES = "AR AT AU BE BR CA CH CL CN DE DK ES FI FR GB HK ID IN IT JP KR MX MY NL NO NZ PH PL PT RU SA SE TR TW US ZA".split(" ");

/** The line of models that the free or default app of each maker uses. The newest of the line is asked, and its name is stored. */
const LINES: Record<"chatgpt" | "gemini" | "claude" | "perplexity", RegExp> = {
  chatgpt: /^gpt-(\d+)(?:\.(\d+))?$/,
  gemini: /^gemini-(\d+)(?:\.(\d+))?-flash$/,
  claude: /^claude-sonnet-(\d+)(?:-(\d{1,2}))?$/,
  perplexity: /^sonar()()$/,
};
export function newest(line: keyof typeof LINES, models: Model[]): string | null {
  const found = models.flatMap(({ model_name: name }) => {
    const version = LINES[line].exec(name);
    return version ? [{ name, major: Number(version[1]), minor: Number(version[2] ?? 0) }] : [];
  });
  return found.sort((a, b) => b.major - a.major || b.minor - a.minor)[0]?.name ?? null;
}

const searches = (one: Model) => one.web_search_supported === true && one.task_post_supported === true;

/** Decides how a run asks one platform. A place or language it does not know is said so, never replaced by another. */
export async function planOf(platform: Platform, siteId: string, signal: AbortSignal): Promise<Plan> {
  const [found] = await db.select().from(site).where(eq(site.id, siteId));
  if (!found?.confirmedAt) throw new StepError("final", "profile_not_confirmed");
  const { country, language, city, locationCode } = found as { country: string; language: string; city: string | null; locationCode: number | null };
  const list = async <T>(endpoint: ListName, shape: z.ZodType<T>): Promise<T[]> => {
    const answer = await askNow({ endpoint, params: {}, rhythm: "daily" }, { siteId: null, signal });
    const rows = answer.state === "empty" ? [] : answer.result.flatMap((row) => shape.safeParse(row).data ?? []);
    // A list that says nothing does not say "not supported".
    if (!rows.length) throw new StepError("unit", "not_understood");
    return rows;
  };
  const none: Plan = { platform, state: "ready", reason: null, model: null, locationCode: null, country: null, city: null, language };
  const notAsked = (reason: string): Plan => ({ ...none, state: "not_asked", reason });
  const speaks = async (endpoint: "chatgpt_languages" | "gemini_languages" | "ai_mode_languages") => (await list(endpoint, LANGUAGE)).some(({ language_code: code }) => code === language);
  const model = async (line: keyof typeof LINES, suits: (one: Model) => boolean = () => true) => newest(line, (await list(`${line}_models`, MODEL)).filter(suits));
  const asks = async (named: Promise<string | null>, where: Partial<Plan> = {}): Promise<Plan> => {
    const name = await named;
    if (!name) throw new StepError("unit", "model_unavailable");
    return { ...none, ...where, model: name };
  };
  /** The city of the firm, or its country when it serves all of it. */
  const inGoogle = async (): Promise<Partial<Plan> | null> => {
    if (locationCode) return { locationCode, country, city };
    const places = await placesOf(country, signal);
    return places && { locationCode: places.code, country };
  };

  switch (platform) {
    case "chatgpt": {
      const answer = await askNow({ endpoint: "chatgpt_places", params: { country: country.toLowerCase() }, rhythm: "daily" }, { siteId: null, signal });
      const rows = answer.state === "empty" ? [] : answer.result;
      const whole = rows.map((row) => PLACE.extend({ location_type: z.string() }).safeParse(row).data).find((row) => row?.location_type === "Country");
      // Places without their country are a list in another form, not a country that is not there.
      if (!whole && rows.length) throw new StepError("unit", "not_understood");
      if (!whole) return notAsked("place_not_supported");
      return (await speaks("chatgpt_languages")) ? { ...none, locationCode: whole.location_code, country } : notAsked("language_not_supported");
    }
    case "gemini": {
      const where = await inGoogle();
      if (!where || !(await list("gemini_places", PLACE)).some(({ location_code: code }) => code === where.locationCode)) return notAsked("place_not_supported");
      return (await speaks("gemini_languages")) ? { ...none, ...where } : notAsked("language_not_supported");
    }
    case "google_overview":
    case "google_ai_mode": {
      const where = await inGoogle();
      if (!where) return notAsked("place_not_supported");
      return platform === "google_overview" || (await speaks("ai_mode_languages")) ? { ...none, ...where } : notAsked("language_not_supported");
    }
    case "claude":
      if (!CLAUDE_COUNTRIES.includes(country)) return notAsked("place_not_supported");
      return asks(model("claude", searches), { country, city });
    case "perplexity":
      return asks(model("perplexity"), { country });
    case "chatgpt_memory":
      return asks(model("chatgpt"));
    case "gemini_memory":
      return asks(model("gemini"));
    case "claude_memory":
      // What it remembers is compared with what it finds, so it is the same model.
      return asks(model("claude", searches));
  }
}
