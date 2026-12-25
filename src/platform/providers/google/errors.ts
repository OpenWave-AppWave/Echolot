import type { z } from "zod";

/**
 * Why Google did not give something. `auth`: it will not by itself, so nothing asks again until a person acts. Never carries
 * what was sent or received.
 */
export class GoogleError extends Error {
  readonly auth: boolean;
  constructor(readonly code: "google_revoked" | "google_no_access" | "google_key_refused" | "google_client_refused" | "google_api_off" | "not_connected" | "not_sent" | "no_answer" | "too_large" | "too_many" | "provider_error" | "not_understood") {
    super(code);
    this.auth = ["google_revoked", "google_no_access", "google_key_refused", "google_client_refused", "not_connected"].includes(code);
  }
}

/** Google's answer in the shape that was asked for, or it is not understood. */
export function understood<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GoogleError("not_understood");
  return parsed.data;
}
