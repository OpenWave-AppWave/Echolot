import { createMember, expect, expectSignedIn, signIn, signOut, test } from "./fixtures";

test("@critical health reports the database as up", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ ok: true, db: "up" });
});

test("@critical @screen:sign-in @screen:home a member made on the command line signs in, returns to the asked page and signs out", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  const member = createMember("smoke");
  await signIn(page, member, { path: "/sign-in?next=%2Fsettings%2Fteam" });
  await expect(page).toHaveURL(/\/settings\/team$/);
  await expect(page.getByRole("row", { name: new RegExp(member.name) }).first()).toBeVisible();
  await page.getByRole("link", { name: "All sites" }).click();
  await expect(page).toHaveURL(/\/sites$/);
  await expect(page.getByRole("heading", { level: 1, name: "All sites" })).toBeVisible();
  await expectSignedIn(page, member.name);
  await signOut(page);
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fsettings$/);
  expect(errors).toEqual([]);
});
