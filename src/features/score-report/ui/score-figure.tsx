import type { ReactNode } from "react";
import type { LevelsView } from "@/lib/comparison";

/** The score as one large figure. */
export const ScoreFigure: (props: { siteId: string; search: Record<string, string | string[] | undefined>; levels?: LevelsView | null }) => Promise<ReactNode> = async () => null;
