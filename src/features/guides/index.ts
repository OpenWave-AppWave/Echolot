import type { GuideKey } from "./types";
import { textOf } from "./ui/words";

export { factsOf, guideFor, offeredFor } from "./state";
export { type Facts, GUIDES, type GuideKey, INSTANCE_GUIDES } from "./types";
export { GuideBody } from "./ui/guide-body";
export { GuideHint } from "./ui/guide-hint";
export { GuideList } from "./ui/guide-list";
export const guideTitle = async (guide: GuideKey) => (await textOf(guide)).title;
