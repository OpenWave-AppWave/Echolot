import type { z } from "zod";

/** Why Bing did not give something. `auth`: it will not by itself, so nothing asks again until a person acts. Never carries what was sent or received. */
export class BingError extends Error {
  readonly auth: boolean;
  constructor(readonly code: "bing_key_refused" | "bing_no_access" | "not_sent" | "no_answer" | "too_large" | "too_many" | "provider_error" | "not_understood") {
    super(code);
    this.auth = code === "bing_key_refused" || code === "bing_no_access";
  }
}

/** Bing's answer in the shape that was asked for, or it is not understood. */
export function understood<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BingError("not_understood");
  return parsed.data;
}
