import { createMember, expect, expectSignedIn, formAlert, HOME, newUserPage, signIn, test } from "./fixtures";

test("an unknown email and a wrong password get the same message", async ({ page }) => {
  const member = createMember("generic");
  for (const given of [{ email: member.email, password: "wrong-password-123" }, { email: `nobody.${member.email}`, password: member.password }]) {
    await signIn(page, given, { expectSuccess: false });
    await expect(formAlert(page)).toHaveText("Invalid email or password.");
  }
  await signIn(page, { email: `  ${member.email.toUpperCase()} `, password: member.password });
  await expectSignedIn(page, member.name);
});

test("without a connection the form says so and can be sent again", async ({ page, context }) => {
  const member = createMember("offline");
  await page.goto("/sign-in");
  await context.setOffline(true);
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Password", { exact: true }).fill(member.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(formAlert(page)).toHaveText("Something went wrong. Try again.");
  // The field behind the form asks for its code within 1.2 s; without it the form must stay.
  await page.waitForTimeout(2000);
  await expect(page.getByLabel("Email")).toHaveValue(member.email);
  await context.setOffline(false);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expectSignedIn(page, member.name);
});

for (const next of ["https%3A%2F%2Fevil.example%2F", "%2F.%2F%2Fevil.example%2F"])
  test(`an address outside the app (${decodeURIComponent(next)}) leads to the sites of the app`, async ({ page, baseURL }) => {
    await signIn(page, createMember("redirect"), { path: `/sign-in?next=${next}` });
    await expect(page).toHaveURL((url) => url.origin === new URL(baseURL!).origin && HOME.test(url.pathname));
  });

test("a form sent before the page's scripts run never puts the password in the address", async ({ browser }) => {
  const page = await newUserPage(browser, { javaScriptEnabled: false });
  await page.goto("/sign-in");
  await page.locator("#email").fill("someone@example.com");
  await page.locator("#password").fill("a-secret-password-1");
  await page.locator("form button[type=submit]").click();
  await page.waitForLoadState();
  expect(page.url()).not.toContain("secret");
});

test("a fourth try within 10 seconds is refused", async ({ page }) => {
  await page.goto("/sign-in");
  for (let attempt = 1; attempt <= 4; attempt++) {
    await page.getByLabel("Email").fill("nobody@example.com");
    await page.getByLabel("Password", { exact: true }).fill(`wrong-password-${attempt}`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(formAlert(page)).toHaveText(attempt < 4 ? "Invalid email or password." : /^Too many attempts\. Try again in \d+ s\.$/);
  }
});
