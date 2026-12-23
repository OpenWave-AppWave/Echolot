import type { Page } from "@playwright/test";
import { choose, createMember, expect, expectSignedIn, formAlert, newPassword, newUserPage, signIn, sql, test, toast, uniqueEmail } from "./fixtures";

const own = (page: Page) => page.getByRole("alertdialog").getByLabel("Your Echolot password");
async function memberAction(page: Page, name: string, action: string) {
  await page.goto("/settings/team");
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}
async function invite(page: Page, password: string, email: string, role?: string) {
  await page.getByLabel("Email").fill(email);
  if (role) await choose(page.getByRole("combobox", { name: "Role" }), role);
  await page.getByLabel("Your Echolot password").fill(password);
  await page.getByRole("button", { name: /^(Create link|Send invite)$/ }).click();
}
const linkFor = async (page: Page, email: string) => {
  const link = page.getByRole("textbox", { name: `Invite link for ${email}` });
  await expect(link).toBeVisible({ timeout: 20_000 });
  return link.inputValue();
};

test("@screen:team @screen:invite an invite makes one account with its role and signs the person in", async ({ page, browser }) => {
  const admin = createMember("inviter");
  await signIn(page, admin, { path: "/sign-in?next=%2Fsettings%2Fteam" });
  const email = uniqueEmail("invitee");
  await invite(page, "not-the-right-one", email, "Admin");
  await expect(page.getByText("Wrong password.")).toBeVisible();
  // The chosen role is still there, so the next try invites with it.
  await expect(page.getByRole("combobox", { name: "Role" })).toHaveText("Admin");
  await invite(page, admin.password, email);
  const link = await linkFor(page, email);
  await invite(page, admin.password, email);
  await expect(page.getByText("There is already an open invite for this address.")).toBeVisible();
  await invite(page, admin.password, admin.email);
  await expect(page.getByText("This person already has an account.")).toBeVisible();

  const invitee = await newUserPage(browser);
  await invitee.goto(link);
  await expect(invitee.getByLabel("Email")).toHaveValue(email);
  await invitee.getByLabel("Full name").fill("Jan Invitee");
  await invitee.getByLabel("Password", { exact: true }).fill(newPassword());
  await invitee.getByRole("button", { name: "Create account" }).click();
  await expectSignedIn(invitee, "Jan Invitee");
  await invitee.goto("/settings/instance");
  await expect(invitee.getByRole("heading", { name: "Background work" })).toBeVisible();

  const stranger = await newUserPage(browser);
  await stranger.goto(link);
  await expect(stranger.getByRole("heading", { name: "Invite no longer valid" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("cell", { name: "Invite accepted" }).first()).toBeVisible();
});

test("a withdrawn invite no longer works", async ({ page, browser }) => {
  const admin = createMember("revoker");
  await signIn(page, admin, { path: "/sign-in?next=%2Fsettings%2Fteam" });
  const email = uniqueEmail("revoked");
  await invite(page, admin.password, email);
  const link = await linkFor(page, email);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: `Withdraw the invite for ${email}` })).toBeVisible();
  // The whole table fits: nothing of it is off to the side.
  expect(await page.getByRole("table").evaluateAll((tables) => tables.filter((table) => table.scrollWidth > table.parentElement!.clientWidth).length)).toBe(0);
  await page.getByRole("button", { name: `Withdraw the invite for ${email}` }).click();
  await expect(toast(page, "Invite withdrawn")).toBeVisible();
  await expect(page.getByRole("button", { name: `Withdraw the invite for ${email}` })).toHaveCount(0);
  await expect(page.locator("#main")).toBeFocused();
  const invitee = await newUserPage(browser);
  await invitee.goto(link);
  await expect(invitee.getByRole("heading", { name: "Invite no longer valid" })).toBeVisible();
});

test("@screen:new-password a temporary password ends sessions and must be replaced", async ({ page, browser }) => {
  const [admin, target] = [createMember("tempadmin"), createMember("temptarget", "member")];
  await signIn(page, admin);
  const theirs = await newUserPage(browser);
  await signIn(theirs, target);
  await expectSignedIn(theirs, target.name);

  await memberAction(page, target.name, "Set temporary password");
  await expect(own(page)).toBeFocused();
  await own(page).fill("not-the-right-one");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alertdialog").getByText("Wrong password.")).toBeVisible();
  await own(page).fill(admin.password);
  await page.getByRole("button", { name: "Set password" }).click();
  const shown = page.getByRole("textbox", { name: `Temporary password for ${target.name}` });
  await expect(shown).toBeVisible();
  const temporary = await shown.inputValue();
  expect(temporary).toHaveLength(16);

  await theirs.reload();
  await expect(theirs).toHaveURL(/\/sign-in/);
  await signIn(theirs, { email: target.email, password: temporary });
  await theirs.goto("/settings/team");
  await expect(theirs).toHaveURL(/\/new-password$/);
  const set = async (password: string) => {
    await theirs.getByLabel("New password", { exact: true }).fill(password);
    await theirs.getByLabel("Repeat new password").fill(password);
    await theirs.getByRole("button", { name: "Set password" }).click();
  };
  await set(temporary);
  await expect(theirs.getByText("The new password must differ from the temporary one.")).toBeVisible();
  await set(newPassword());
  await expectSignedIn(theirs, target.name);
});

test("removing access signs the person out everywhere; restoring gives it back", async ({ page, browser }) => {
  const [admin, target] = [createMember("removeadmin"), createMember("removetarget", "member")];
  await signIn(page, admin);
  const theirs = await newUserPage(browser);
  await signIn(theirs, target);
  await expectSignedIn(theirs, target.name);
  await memberAction(page, target.name, "Remove access");
  await expect(page.getByRole("alertdialog")).toContainText(target.email);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: `Actions for ${target.name}` })).toBeFocused();
  await memberAction(page, target.name, "Remove access");
  await own(page).fill(admin.password);
  await page.getByRole("button", { name: "Remove access" }).click();
  await expect(page.getByRole("row", { name: new RegExp(target.name) }).getByText("No access", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(page.locator("#main")).toBeFocused();
  await theirs.reload();
  await expect(theirs).toHaveURL(/\/sign-in/);
  await signIn(theirs, target, { expectSuccess: false });
  await expect(formAlert(theirs)).toHaveText("Invalid email or password.");

  await memberAction(page, target.name, "Restore access");
  await own(page).fill(admin.password);
  await page.getByRole("button", { name: "Restore access" }).click();
  await expect(page.getByRole("row", { name: new RegExp(target.name) }).getByText("Active", { exact: true }).filter({ visible: true })).toBeVisible();
  const again = await newUserPage(browser);
  await signIn(again, target);
  await expectSignedIn(again, target.name);
});

test("a role is changed by somebody else only, and counts at once", async ({ page, browser }) => {
  const [admin, target] = [createMember("roleadmin"), createMember("roletarget")];
  await signIn(page, admin);
  const theirs = await newUserPage(browser);
  await signIn(theirs, target, { path: "/sign-in?next=%2Fsettings%2Finstance" });
  await expect(theirs.getByRole("heading", { name: "Background work" })).toBeVisible();
  await memberAction(page, target.name, "Take the admin role");
  await own(page).fill(admin.password);
  await page.getByRole("button", { name: "Change role" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Actions for ${admin.name}` })).toHaveCount(0);
  await theirs.reload();
  // Still signed in, and sent on to a page that is theirs.
  await expect(theirs).toHaveURL(/\/(settings)?$/);
  await expect(theirs.getByRole("button", { name: `Account menu: ${target.name}` })).toBeVisible();
  expect(sql(`select role from "user" where email = '${target.email}'`)).toBe("member");
});
