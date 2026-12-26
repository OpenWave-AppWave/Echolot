import { choose, createMember, expect, expectSignedIn, newPassword, newUserPage, signIn, signOut, test, toast } from "./fixtures";

test("@screen:account a changed password needs the current one and ends other sessions", async ({ page, browser }) => {
  const member = createMember("pwchange", "member");
  await signIn(page, member);
  const other = await newUserPage(browser);
  await signIn(other, member);
  await expectSignedIn(other, member.name);
  const before = await page.context().cookies();

  await page.goto("/settings");
  const chosen = newPassword();
  const change = async (current: string) => {
    await page.getByLabel("Current password").fill(current);
    await page.getByLabel("New password", { exact: true }).fill(chosen);
    await page.getByLabel("Repeat new password").fill(chosen);
    await page.getByRole("button", { name: "Change password" }).click();
  };
  await change("not-the-current-one");
  await expect(page.getByText("Wrong password.")).toBeVisible();
  await change(member.password);
  await expect(page.getByText("Password changed. Your other sessions and open invites have ended.")).toBeVisible();
  await other.reload();
  await expect(other).toHaveURL(/\/sign-in/);

  // This browser goes on with a session of its own; a copy of its old cookie ended with the old password.
  await page.reload();
  await expect(page.getByRole("heading", { name: "App settings" })).toBeVisible();
  expect((await page.context().cookies()).find((c) => c.name === "known_device")?.httpOnly).toBe(true);
  const copy = await newUserPage(browser);
  await copy.context().addCookies(before);
  await copy.goto("/settings");
  await expect(copy).toHaveURL(/\/sign-in/);
  await signOut(page);
  await signIn(page, { email: member.email, password: chosen });
  await expectSignedIn(page, member.name);
});

test("a name is saved and a session elsewhere can be ended", async ({ page, browser }) => {
  const member = createMember("sessions", "member");
  await signIn(page, member, { path: "/sign-in?next=%2Fsettings" });
  await page.getByLabel("Full name").fill("Ola Nowa");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Account menu: Ola Nowa" })).toBeVisible();

  const elsewhere = await newUserPage(browser);
  await signIn(elsewhere, member);
  await expectSignedIn(elsewhere, "Ola Nowa");
  await page.reload();
  await expect(page.getByText("This one")).toHaveCount(1);
  await page.getByRole("button", { name: /^End the session/ }).click();
  await expect(toast(page, "Session ended")).toBeVisible();
  await expect(page.getByRole("button", { name: /^End the session/ })).toHaveCount(0);
  await elsewhere.reload();
  await expect(elsewhere).toHaveURL(/\/sign-in/);
});

test("the chosen language follows the person to another browser", async ({ page, browser }) => {
  const member = createMember("lang", "member");
  await signIn(page, member, { path: "/sign-in?next=%2Fsettings" });
  await choose(page.getByRole("combobox", { name: "Language" }), "Polski");
  await expect(page.getByRole("heading", { level: 1, name: "Ustawienia aplikacji" })).toBeVisible();
  const elsewhere = await newUserPage(browser);
  await signIn(elsewhere, member, { path: "/sign-in?next=%2Fsettings" });
  await expect(elsewhere.getByRole("heading", { level: 1, name: "Ustawienia aplikacji" })).toBeVisible();
});
