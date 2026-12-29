import { cache } from "react";
import type { MaterialOf } from "@/features/articles";
import { articleMaterial } from "@/features/score-report/server";
import { contradictions, registerOf } from "@/features/sites/server";

/** The question, the facts and what is missing, as the brief of its task has them. Made once per request. */
export const materialOf: MaterialOf = cache((siteId: string, topicId: string) => articleMaterial(siteId, topicId, { registerOf, contradictions }));
