import type { ReactNode } from "react";
import type { Analysis } from "../analysis/page";

/** `word`: whether at least half of the step before is left; null where no verdict may be said. */
export type AnswerStep = { key: "answers" | "named" | "recommended" | "first"; count: number; word: "good" | "bad" | null };

/** The way from an answer to a recommendation, counted from the same answers. Null: it cannot be drawn. */
export const answerSteps: (figures: Analysis["figures"], isBroad: boolean) => AnswerStep[] | null = () => null;

export const AnswerFunnel: (props: { figures: Analysis["figures"]; answers: Analysis["report"]["answers"] }) => ReactNode = () => null;
