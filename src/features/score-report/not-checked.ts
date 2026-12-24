/** What a client is asked to open: each shows something nobody can see from outside. */
export const ACCESSES = ["search_console", "bing_webmaster_tools", "ga4", "listing_panel", "server_logs", "cdn_panel", "cms", "fact_sheet"] as const;

/**
 * What a run did not check. `unread`: the checks that nobody could look at, as they are stored with the score.
 * shortcut: every access is asked for, until a feature connects one of them.
 */
export const notCheckedOf = (unread: string[]) => ({ checks: unread, accesses: ACCESSES });
