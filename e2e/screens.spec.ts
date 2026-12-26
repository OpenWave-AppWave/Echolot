import type { BrowserContextOptions } from "@playwright/test";
import { createMember, expect, newUserPage, signIn, test, wcagViolations } from "./fixtures";

const PUBLIC = ["/sign-in", "/forgot-password", "/invite/not-a-real-token", "/connect/not-a-real-token", "/reset-password/not-a-real-token"];
const SIGNED_IN = ["/", "/sites", "/settings", "/settings/team", "/settings/tools", "/connect", "/settings/instance", "/no-such-page"];

for (const locale of ["en-GB", "pl-PL"])
  for (const colorScheme of ["light", "dark"] as const)
    test(`every screen passes axe and never scrolls sideways (${locale}, ${colorScheme})`, async ({ browser }) => {
      test.setTimeout(180_000);
      const options: BrowserContextOptions = { locale, colorScheme, reducedMotion: "reduce" };
      const [visitor, member] = [await newUserPage(browser, options), await newUserPage(browser, options)];
      await signIn(member, createMember("screens"));
      for (const [page, paths] of [[visitor, PUBLIC], [member, SIGNED_IN]] as const)
        for (const path of paths)
          for (const width of [320, 390, 768, 1440]) {
            await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
            await page.goto(path);
            await page.waitForLoadState("networkidle");
            const at = `${path} at ${width} px`;
            await expect(page.locator("html"), at).toHaveAttribute("lang", locale.slice(0, 2));
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBe(0);
            if (width === 390 || width === 1440) expect(await wcagViolations(page), at).toEqual([]);
          }
    });

test("@screen:instance the card shows what the worker reported, and a silent one", async ({ page }) => {
  await signIn(page, createMember("card"), { path: "/sign-in?next=%2Fsettings%2Finstance" });
  await expect(page.getByText(/^Background work runs\. Last report:/)).toBeVisible();
  await expect(page.getByText("No failed job in the last 7 days.")).toBeVisible();
});
