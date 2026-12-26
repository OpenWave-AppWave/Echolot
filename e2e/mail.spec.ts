import { createMember, expect, expectSignedIn, formAlert, HOME, inbox, newPassword, newUserPage, signIn, sql, test, toast, uniqueEmail } from "./fixtures";

// GreenMail (compose.dev.yaml) stands in for the mail service; INSECURE_MAIL_TEST_HOSTS lets its private address, its
// port 3465 and its self-signed certificate through.
test("@screen:forgot-password @screen:reset-password the mail server carries invites and reset links, and stops with the password of whoever set it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  sql("delete from app_setting where name = 'system_smtp'");
  // Every admin is told of a change before the page answers. Nothing else runs now, so the members of other specs can go.
  sql(`update "user" set deactivated_at = now() where deactivated_at is null and email like '%@example.com'`);
  const [setter, other] = [createMember("setter"), createMember("other")];
  const visitor = await newUserPage(browser);
  await visitor.goto("/forgot-password");
  await expect(visitor.getByText(/This instance sends no email now/)).toBeVisible();

  await signIn(page, setter, { path: "/sign-in?next=%2Fsettings%2Finstance" });
  const smtp = page.getByRole("region", { name: "Mail server" });
  const save = async (from: string, password = "greenmail-pass-123") => {
    await smtp.getByLabel("SMTP server").fill("greenmail");
    await smtp.getByLabel("Port").fill("3465");
    await smtp.getByLabel("Login").fill("jan");
    await smtp.getByLabel("Password", { exact: true }).fill(password);
    await smtp.getByLabel("Sender address").fill(from);
    await smtp.getByLabel("Your Echolot password").fill(setter.password);
    await smtp.getByRole("button", { name: "Test and save" }).click();
  };
  await save("no-reply@echolot.example", "wrong-password-123");
  await expect(smtp.getByText(/^Not saved: wrong login or password/)).toBeVisible({ timeout: 40_000 });
  await save("no-reply@echolot.example");
  await expect(smtp.getByText("Signed in to the server and saved.")).toBeVisible({ timeout: 40_000 });
  await expect(smtp.getByText("Works", { exact: true })).toBeVisible();

  const invitee = uniqueEmail("mailed");
  await page.goto("/settings/team");
  await page.getByLabel("Email").fill(invitee);
  await page.getByLabel("Your Echolot password").fill(setter.password);
  await page.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText(`Invite emailed to ${invitee}.`)).toBeVisible({ timeout: 20_000 });
  const mailTo = async (address: string, subject: RegExp) => {
    await expect.poll(async () => (await inbox(address)).some((m) => subject.test(m.subject)), { timeout: 30_000 }).toBe(true);
    return (await inbox(address)).findLast((m) => subject.test(m.subject))!;
  };
  const invited = await mailTo(invitee, /invited you to Echolot$/);
  expect(invited.source).toMatch(/Content-Type: text\/html/i);
  const guest = await newUserPage(browser);
  await guest.goto(invited.body.match(/\/invite\/[\w-]{40,}/)![0]);
  await expect(guest.getByRole("heading", { name: "Join Echolot" })).toBeVisible();

  // The same answer to an address nobody has, and no mail.
  const [forgetful, stranger] = [createMember("forgetful", "member"), uniqueEmail("stranger")];
  for (const address of [stranger, forgetful.email.toUpperCase()]) {
    await visitor.goto("/sign-in");
    await visitor.getByRole("link", { name: "Forgot your password?" }).click();
    await expect(visitor.getByRole("heading", { name: "Reset password" })).toBeVisible();
    await visitor.getByLabel("Email").fill(address);
    await visitor.getByRole("button", { name: "Send link" }).click();
    await expect(visitor.getByText(/^If this address belongs to an Echolot account, a link is on its way/)).toBeVisible();
  }
  const mail = await mailTo(forgetful.email, /^Reset your Echolot password$/);
  expect(mail.from).toBe("no-reply@echolot.example");
  expect(await inbox(stranger)).toEqual([]);
  const link = mail.body.match(/\/reset-password\/[\w-]{40,}/)![0];
  await visitor.goto(link);
  await expect(visitor.getByLabel("Email")).toHaveValue(forgetful.email);
  const chosen = newPassword();
  const reset = async (repeat: string) => {
    await visitor.getByLabel("New password", { exact: true }).fill(chosen);
    await visitor.getByLabel("Repeat new password").fill(repeat);
    await visitor.getByRole("button", { name: "Save and sign in" }).click();
  };
  await reset(`${chosen}x`);
  await expect(formAlert(visitor)).toHaveText("The passwords do not match.");
  await reset(chosen);
  await expect(visitor).toHaveURL(HOME);
  await expectSignedIn(visitor, forgetful.name);
  await visitor.goto(link);
  await expect(visitor.getByRole("heading", { name: "Link no longer valid" })).toBeVisible();
  const old = await newUserPage(browser);
  await signIn(old, forgetful, { expectSuccess: false });
  await expect(formAlert(old)).toHaveText("Invalid email or password.");

  // Another sender: the admins hear of it through the server they had.
  await page.goto("/settings/instance");
  await save("elsewhere@echolot.example");
  await expect(smtp.getByText("Signed in to the server and saved.")).toBeVisible({ timeout: 40_000 });
  await mailTo(other.email, /^Echolot: the system mail server changed$/);

  await page.goto("/settings");
  await page.getByLabel("Current password").fill(setter.password);
  setter.password = newPassword();
  await page.getByLabel("New password", { exact: true }).fill(setter.password);
  await page.getByLabel("Repeat new password").fill(setter.password);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("link", { name: "Confirm it" })).toBeVisible();

  const colleague = await newUserPage(browser);
  await signIn(colleague, other, { path: "/sign-in?next=%2Fsettings%2Finstance" });
  const theirs = colleague.getByRole("region", { name: "Mail server" });
  await expect(theirs.getByText("Waits for confirmation", { exact: true })).toBeVisible();
  for (const password of ["not-the-right-one", other.password]) {
    await theirs.getByLabel("Your Echolot password").first().fill(password);
    await theirs.getByRole("button", { name: "Confirm the server" }).click();
    if (password !== other.password) await expect(theirs.getByText("Wrong password.")).toBeVisible();
  }
  await expect(theirs.getByText("Works", { exact: true })).toBeVisible();

  await theirs.getByRole("button", { name: "Remove server" }).click();
  await colleague.getByRole("alertdialog").getByLabel("Your Echolot password").fill(other.password);
  await colleague.getByRole("alertdialog").getByRole("button", { name: "Remove server" }).click();
  await expect(toast(colleague, "Mail server removed")).toBeVisible();
  await expect(theirs.getByText("Not set: invites and reset links are not emailed")).toBeVisible();
  await expect(theirs.getByLabel("SMTP server")).toHaveValue("");
});
