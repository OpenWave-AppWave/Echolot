"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import type { StartAction } from "./kinds";

/** Starts an article from a question of customers. One that the website answers already leads to that page. */
export function StartArticle({ siteId, topicId, start }: { siteId: string; topicId: string; start: StartAction }) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, begin] = useTransition();
  const [refused, setRefused] = useState<{ error: string; page?: string }>();
  return (
    <div className="grid justify-items-start gap-2">
      <Button type="button" variant="secondary" pending={pending} onClick={() => begin(async () => {
        const result = await settle(start)(siteId, topicId);
        if (result.ok) return router.push(`/sites/${siteId}/questions/articles/${result.id}`);
        setRefused(result);
      })}>{t("articles.start")}</Button>
      <div role="status" className="max-w-[56ch] text-sm empty:hidden">
        {refused && <>{t(`errors.${refused.error}`)}{"page" in refused && refused.page && <> <Link href={`/sites/${siteId}/questions?${new URLSearchParams({ page: refused.page })}`} className="underline underline-offset-4 [overflow-wrap:anywhere]">{refused.page}</Link></>}</>}
      </div>
    </div>
  );
}
