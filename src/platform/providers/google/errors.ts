/**
 * Why Google did not give something. `auth`: it will not by itself, so nothing asks again until a person acts. Never carries
 * what was sent or received.
 */
export class GoogleError extends Error {
  readonly auth: boolean;
  constructor(readonly code: "google_revoked" | "google_no_access" | "google_key_refused" | "google_client_refused" | "google_api_off" | "not_connected" | "not_sent" | "no_answer" | "too_many" | "provider_error" | "not_understood") {
    super(code);
    this.auth = ["google_revoked", "google_no_access", "google_key_refused", "google_client_refused", "not_connected"].includes(code);
  }
}
