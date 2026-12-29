import type { ArticleFigures } from "@/platform/db/article-schema";
import type { Subject } from "@/platform/db/question-kinds";
import type { Fact } from "./check";

/** What is known about one question of customers. Another feature holds it: the page and the worker pass it in. */
export type Material = {
  question: string; subject: Subject; service: string | null;
  /** The page that answers it in full, as the last measurement read it. */
  answeredOn: string | null;
  /** Confirmed and not contradicted: only these may be stated. */
  facts: Fact[];
  /** What to ask the owner, because no fact holds it. */
  asks: string[];
  phrases: string[];
};
export type MaterialOf = (siteId: string, topicId: string) => Promise<Material | null>;
/** How a published article does. `rival`: another page of ours that stands in Google for its phrases. */
export type FiguresOf = (siteId: string, of: { topicId: string; pageId: string | null; url: string; /** The day it was published. */ since: Date; zone: string }) => Promise<{ figures: ArticleFigures; rival: string | null }>;
