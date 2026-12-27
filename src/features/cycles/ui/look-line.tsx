"use client";

import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";
import type { ComponentProps } from "react";
import { RateLine } from "@/components/rate-line";

/** The line of the changes: its last day is a daily check, which is no measurement. `last`: as it is written, with its places for values. */
export function LookLine({ last, ...line }: ComponentProps<typeof RateLine> & { last: string }) {
  const messages = useMessages();
  return (
    <NextIntlClientProvider locale={useLocale()} messages={{ ...messages, rate: { ...messages.rate, last } }}>
      <RateLine {...line} />
    </NextIntlClientProvider>
  );
}
