import { expect, it } from "vitest";
import { notCheckedOf } from "./not-checked";

it("[R.10] what was not checked is never empty: the accesses are asked for also when every check was read", () => {
  expect(notCheckedOf([])).toEqual({ checks: [], accesses: ["search_console", "bing_webmaster_tools", "ga4", "listing_panel", "server_logs", "cdn_panel", "cms", "fact_sheet"] });
  expect(notCheckedOf(["bing_current", "real_bot_access"])).toMatchObject({ checks: ["bing_current", "real_bot_access"], accesses: { length: 8 } });
});
