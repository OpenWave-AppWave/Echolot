import type { Action, Facts, Guide, GuideKey, GuideText, Label } from "./types";

// Messages for somebody else to act on, as plain text. Only words of the tutorial and values it shows are in them.

/** The button's name in the other panel, in both languages it may be shown in. */
export const labelOf = ({ pl, en }: Label) => (pl === en ? `"${pl}"` : `"${pl}" / "${en}"`);

const labelIn = (action: Action) => ("button" in action && action.button ? labelOf(action.button) : null);
const linkIn = (action: Action, facts: Facts) => (action.kind === "open" ? action.url(facts) : null);

/**
 * With no account to let in, the steps of a Google tutorial that hand it access cannot be done: only the last one, the
 * sign-in, is left, and there is nothing to send to somebody else.
 */
export const isSignInOnly = (guide: GuideKey, { account }: Pick<Facts, "account">) => (guide === "search_console" || guide === "analytics") && !account;

/** The whole tutorial: every step with its link, value and button label. `hello`: who asks and for what website. `atEnd`: what the last step needs from here. */
export function messageOf(guide: Guide, text: GuideText, facts: Facts, hello: string, atEnd: string[] = []): string {
  const steps = guide.actions.map((action, i) => {
    const { do: what, see } = text.steps[i];
    return [`${i + 1}. ${what}`, see, linkIn(action, facts), action.kind === "copy" ? action.value(facts) : null, labelIn(action), ...(action.kind === "finish" ? atEnd : [])].filter(Boolean).join("\n");
  });
  return [hello, ...steps].join("\n\n");
}

/** The short one for "I do not see the button": where to go and what the buttons are called. */
export function blockedMessageOf(guide: Guide, facts: Facts, hello: string): string {
  const link = guide.actions.map((action) => linkIn(action, facts)).find(Boolean);
  const labels = guide.actions.map(labelIn).filter(Boolean);
  return [hello, link, ...labels].filter(Boolean).join("\n");
}
