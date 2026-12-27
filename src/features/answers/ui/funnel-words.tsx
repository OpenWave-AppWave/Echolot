"use client";

import { NextIntlClientProvider, useLocale } from "next-intl";
import type { ComponentProps } from "react";
import { Funnel } from "@/components/funnel";

/** The funnel with words of its own: it counts answers here. `words`: as they are written, with their places for values. */
export function WordedFunnel({ words, ...funnel }: ComponentProps<typeof Funnel> & { words: Record<"funnelShare" | "funnelStep" | "funnelDroppedLabel", string> }) {
  return (
    <NextIntlClientProvider locale={useLocale()} messages={{ chart: words }}>
      <Funnel {...funnel} />
    </NextIntlClientProvider>
  );
}
