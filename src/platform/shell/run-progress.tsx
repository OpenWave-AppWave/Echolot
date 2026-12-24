import { getTranslations } from "next-intl/server";
import { TideProgress } from "@/components/tide-progress";
import type { runStep } from "@/platform/db/schema";

type StepNow = Pick<typeof runStep.$inferSelect, "key" | "status" | "done" | "total">;

/** What a run does now, with its real counts. */
export async function RunProgress({ steps, starting, expect }: { steps: StepNow[]; /** Before its first step. */ starting: string; expect: string }) {
  const t = await getTranslations();
  const now = steps.find(({ status }) => status === "running" || status === "waiting") ?? steps.find(({ status }) => status === "queued");
  const label = (key: string) => t(`runs.steps.${key as "read_home"}`, { platform: "" });
  return (
    <TideProgress
      label={now ? label(now.key) : starting}
      value={now?.total ? now.done : undefined}
      of={now?.total ?? undefined}
      stages={steps.map(({ key }) => ({ key, label: label(key) }))}
      current={now?.key}
      expect={expect}
    />
  );
}
