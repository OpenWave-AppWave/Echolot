import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("@critical health reports the database as up", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true, db: "up" });
});

for (const colorScheme of ["light", "dark"] as const)
  for (const width of [390, 1440])
    test(`@critical @screen:home the page renders without violations (${colorScheme}, ${width} px)`, async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "Echolot is running" })).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });

test("@screen:home the language choice stays after a reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "Polski" }).click();
  const heading = page.getByRole("heading", { level: 1, name: "Echolot jest uruchomiony" });
  await expect(heading).toBeVisible();
  await page.reload();
  await expect(heading).toBeVisible();
});
