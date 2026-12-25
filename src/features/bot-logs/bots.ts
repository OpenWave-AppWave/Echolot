import type { ListName } from "@/platform/providers/bot-addresses";

/** `live`: a person asked an assistant right now and it opened the page. */
export const CLASSES = ["live", "search", "training"] as const;
export type BotClass = (typeof CLASSES)[number];

/**
 * The bots that are counted, by the name each one gives itself. `list`: where its owner publishes its addresses; without one
 * nobody can tell a real one from a false one. `names`: its owner's domains, asked when the list does not hold an address.
 */
type Bot = { token: string; group: BotClass; list?: ListName; names?: readonly string[] };
export const BOTS: readonly Bot[] = [
  { token: "ChatGPT-User", group: "live", list: "chatgpt_user" },
  { token: "Claude-User", group: "live", list: "claude" },
  { token: "Perplexity-User", group: "live", list: "perplexity_user" },
  { token: "MistralAI-User", group: "live", list: "mistral" },
  { token: "DuckAssistBot", group: "live", list: "duckassistbot" },
  { token: "Googlebot", group: "search", list: "google" },
  // Its list is from January 2024, so an address outside it proves nothing.
  { token: "bingbot", group: "search", list: "bing", names: ["search.msn.com"] },
  { token: "OAI-SearchBot", group: "search", list: "searchbot" },
  { token: "Claude-SearchBot", group: "search", list: "claude" },
  { token: "PerplexityBot", group: "search", list: "perplexitybot" },
  { token: "Applebot", group: "search", list: "apple" },
  { token: "DuckDuckBot", group: "search", list: "duckduckbot" },
  { token: "GPTBot", group: "training", list: "gptbot" },
  { token: "ClaudeBot", group: "training", list: "claude" },
  { token: "CCBot", group: "training", list: "commoncrawl" },
  { token: "meta-externalagent", group: "training" },
  { token: "Amazonbot", group: "training" },
  { token: "Bytespider", group: "training" },
];
export const tokensOf = (group: BotClass) => BOTS.filter((bot) => bot.group === group).map(({ token }) => token);

// With the slash after it, so that the address in the same text ("openai.com/gptbot") is not a second bot. Two write their names
// in another way: "compatible; Bytespider; spider-feedback@bytedance.com" and "DuckDuckBot-Https/1.1".
export const NAMED = new RegExp(`(?<![\\w-])(${BOTS.map(({ token }) => token).join("|")})(?:/|(?<=Bytespider);|(?<=DuckDuckBot)-Https/)`);
/** The same for awk, which looks at no signs around a match. */
export const NAMED_FOR_AWK = `(^|[^A-Za-z0-9_-])((${BOTS.map(({ token }) => token).join("|")})/|Bytespider;|DuckDuckBot-Https/)`;
/** The bot a user agent says it is, or null: a person, or a program that is not counted. */
export const botOf = (agent: string) => NAMED.exec(agent)?.[1] ?? null;
