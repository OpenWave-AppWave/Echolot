import type { ComponentProps } from "react";
import { estimateFor as ofAnswers } from "@/features/answers";
import { ListEstimate } from "@/features/search";
import type { SiteHeader } from "@/features/sites";

/** What a run costs before a person starts it, in words. Each kind is known to another feature. */
export const estimateFor: ComponentProps<typeof SiteHeader>["estimate"] = (of) => (of.kind === "keywords" ? <span className="block pt-3"><ListEstimate /></span> : ofAnswers(of));
