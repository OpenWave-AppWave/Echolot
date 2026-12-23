import type { FlowState } from "@/platform/runs/flow";

export const STATE_BADGE = { live: "info", done: "success", waiting: "neutral", late: "warning", attention: "danger", off: "neutral" } as const satisfies Record<FlowState, string>;

export const STATUS_ID = "site-status";
