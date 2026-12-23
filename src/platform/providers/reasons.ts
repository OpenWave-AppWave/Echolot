type Texts = { (key: string, values?: Record<string, string>): string; has(key: string): boolean };

/** The words for a stored reason. A status of a provider that the app does not know keeps its number. */
export function reasonText(t: Texts, code: string | null): string {
  if (code && t.has(`runs.reasons.${code}`)) return t(`runs.reasons.${code}`);
  const status = /^status_(\d+)$/.exec(code ?? "")?.[1];
  return status ? t("runs.reasons.status", { status }) : t("runs.reasons.unknown");
}
