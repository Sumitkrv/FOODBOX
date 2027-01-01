import { expect, test } from "@playwright/test";
import { accounts, origin, password } from "./support/fixtures.js";
import { emailedLink, signIn, signInOnPage } from "./support/helpers.js";

const newPassword = "a brand new browser phrase";
const browserStorage = (page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));

test("register, verify by email, sign in, and stay signed in after a reload", async ({ page, context }) => {
  const email = "newcomer@foodbox.example.test";
  await page.goto("/register");
  await page.getByLabel("Full name").fill("New Comer");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel(/Phone number/).fill("90000 00000");
  const secret = page.getByLabel("Password", { exact: true });
  await secret.fill("too short");
  await page.getByLabel("Confirm password", { exact: true }).fill("something else");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(secret).toBeFocused();

  await secret.fill("newcomer newcomer");
  await page.getByLabel("Confirm password", { exact: true }).fill("newcomer newcomer");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("This password is too easy to guess.")).toBeVisible();
  await expect(secret).toBeFocused();
  await secret.fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("The passwords do not match.")).toBeVisible();
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Show password", exact: true }).click();
  await expect(secret).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("status")).toContainText("you will receive a verification link");

  await page.goto("/login");
  await signInOnPage(page, email);
  await expect(page.getByRole("alert")).toContainText("Verify your email before signing in.");
  await page.goto(await emailedLink(email, "/verify-email"));
  await expect(page).toHaveURL(`${origin}/verify-email`);
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByRole("status")).toContainText("Email verified");
  await signInOnPage(page, email);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByText("Welcome back, New Comer!")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Welcome back, New Comer!")).toBeVisible();
  expect(await browserStorage(page)).not.toMatch(/token|newcomer|session/i);
  expect((await context.cookies()).filter(({ name }) => /-(at|rt)$/.test(name)).every(({ httpOnly, sameSite, expires }) => httpOnly && sameSite === "Lax" && expires === -1)).toBe(true);
});

test("a verification link opened in another browser asks for a password", async ({ page, browser }) => {
  const email = "elsewhere@foodbox.example.test";
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Else Where");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  const other = await (await browser.newContext({ baseURL: origin })).newPage();
  await other.goto(await emailedLink(email, "/verify-email"));
  await other.getByRole("button", { name: "Verify email" }).click();
  await other.getByLabel("New password", { exact: true }).fill(newPassword);
  await other.getByLabel("Confirm password", { exact: true }).fill(newPassword);
  await other.getByRole("button", { name: "Verify email" }).click();
  await expect(other.getByRole("status")).toContainText("Email verified");
  await signInOnPage(other, email, newPassword);
  await expect(other).toHaveURL(/\/dashboard$/);
  await other.context().close();
});

test("an expired access token is renewed once, also with two tabs open", async ({ page, context }) => {
  await signIn(page, accounts.visitor);
  const second = await context.newPage();
  // Both tabs finish loading first, so that nothing is renewed before the cookie is removed.
  await Promise.all([page, second].map((tab) => tab.goto("/about", { waitUntil: "networkidle" })));
  const refreshToken = async () => (await context.cookies()).find(({ name }) => name === "foodbox-rt")?.value;
  const before = await refreshToken();
  await context.clearCookies({ name: "foodbox-at" });
  let refreshes = 0;
  context.on("response", (response) => { if (response.url().endsWith("/auth/refresh") && response.status() === 200) refreshes += 1; });
  await Promise.all([page.goto("/dashboard"), second.goto("/dashboard")]);
  for (const tab of [page, second]) await expect(tab.getByText("Welcome back, visitor!")).toBeVisible();
  expect(refreshes).toBe(1);
  expect(await refreshToken()).not.toBe(before);
});

test("ISSUE-66: leaving a page while the session is being renewed keeps the customer signed in", async ({ page, context }) => {
  await signIn(page, accounts.visitor);
  for (let round = 0; round < 4; round += 1) {
    await context.clearCookies({ name: "foodbox-at" });
    const renewal = page.waitForRequest((request) => request.url().endsWith("/auth/refresh"));
    // The page goes away after the request was sent and before its answer arrives.
    await page.goto("/dashboard", { waitUntil: "commit" });
    await renewal;
    await page.goto("/dashboard");
    await expect(page.getByText("Welcome back, visitor!")).toBeVisible();
  }
});

test("forgot password, reset by email, and sign in with the new password", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Forgot Password" })).toBeVisible();
  await page.getByLabel("Email address").fill(accounts.forgetful);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByRole("status")).toContainText("If an eligible account exists");
  const link = await emailedLink(accounts.forgetful, "/reset-password");
  await page.goto(link);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("status")).toContainText("Password updated");
  await signInOnPage(page, accounts.forgetful);
  await expect(page.getByRole("alert")).toContainText("The email or password is incorrect.");
  await signInOnPage(page, accounts.forgetful, newPassword);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto(link);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByRole("alert")).toContainText("already used");
  await page.goto("/reset-password");
  await expect(page.getByRole("alert")).toContainText("incomplete");
});

test("private pages return to where the visitor was going, and close again after sign-out", async ({ page, context }) => {
  await page.goto("/track?order=FB-TEST");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Keep me signed in for 30 days").check();
  await signInOnPage(page, accounts.returning);
  await expect(page).toHaveURL(/\/track\?order=FB-TEST$/);
  const remembered = (await context.cookies()).find(({ name }) => name === "foodbox-rt");
  expect(remembered.expires * 1000 - Date.now()).toBeGreaterThan(29 * 86_400_000);
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page.getByText("Signed out.")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
});

test("each role reaches only its own area", async ({ page, browser }) => {
  await signIn(page, accounts.visitor);
  for (const path of ["/admin", "/admin/orders", "/delivery"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
  }
  expect((await page.request.get("/api/v1/admin/orders")).status()).toBe(403);

  for (const [email, home, heading] of [[accounts.agent, "/delivery", "Assigned deliveries are not available yet"], [accounts.admin, "/admin", "Overview"]]) {
    const context = await browser.newContext({ baseURL: origin });
    const staff = await context.newPage();
    await staff.goto("/login");
    await signInOnPage(staff, email);
    await expect(staff).toHaveURL(`${origin}${home}`);
    await expect(staff.getByRole("heading", { name: heading })).toBeVisible();
    if (home === "/admin") {
      await staff.getByRole("link", { name: "Orders", exact: true }).first().click();
      await expect(staff).toHaveURL(/\/admin\/orders$/);
    }
    await context.close();
  }
});

test("a customer sees their devices, ends another one, and edits their details", async ({ page, browser }) => {
  const context = await browser.newContext({ baseURL: origin });
  const other = await context.newPage();
  await signIn(other, accounts.devices);
  await other.goto("/dashboard");
  await expect(other.getByText("Welcome back, devices!")).toBeVisible();
  await signIn(page, accounts.devices);
  await page.goto("/account/security");
  const devices = page.getByRole("region", { name: "Signed-in devices" });
  await expect(devices.getByRole("listitem")).toHaveCount(2);
  await expect(devices.getByText("This device")).toHaveCount(1);
  await devices.getByRole("button", { name: /^Sign out Chrome on Windows$/ }).click();
  await expect(devices.getByRole("status")).toContainText("signed out");
  await expect(devices.getByRole("listitem")).toHaveCount(1);
  await other.getByRole("button", { name: "Saved Addresses" }).click();
  await expect(other).toHaveURL(/\/login$/);
  await expect(other.getByText("Your session has ended. Sign in again to continue.")).toBeVisible();
  await context.close();

  const details = page.getByRole("region", { name: "Your details" });
  await details.getByLabel("Full name").fill("Renamed Person");
  await details.getByLabel(/Phone number/).fill("12");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(details.getByText(/country code/)).toBeVisible();
  await details.getByLabel(/Phone number/).fill("9000000000");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(details.getByRole("status")).toContainText("Your details were saved.");
  await page.goto("/dashboard");
  await expect(page.getByText("Welcome back, Renamed Person!")).toBeVisible();
});

test("signing in as someone else never shows the previous person's data", async ({ page }) => {
  await signIn(page, accounts.profile);
  await page.goto("/dashboard");
  await expect(page.getByText(accounts.profile)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await signInOnPage(page, accounts.returning);
  await expect(page.getByText(accounts.returning)).toBeVisible();
  await expect(page.getByText(accounts.profile)).toHaveCount(0);
});

test("Google sign-in works in the browser with the local test provider", async ({ page }) => {
  await page.goto("/checkout");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await expect(page).toHaveURL(/\/checkout$/);
  await page.goto("/dashboard");
  await expect(page.getByText("Welcome back, Google Person!")).toBeVisible();
  await page.goto("/dashboard/security");
  await expect(page.getByText("You sign in with Google and have no password.")).toBeVisible();
  await page.goto("/login?google=account_exists");
  await expect(page.getByRole("alert")).toContainText("already has a FOODBOX account");
});

test("sign-in works with the keyboard alone", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email address").focus();
  await page.keyboard.type(accounts.visitor);
  await page.keyboard.press("Tab");
  await page.keyboard.type("not the password");
  for (const name of ["Show password", "Keep me signed in for 30 days"]) {
    await page.keyboard.press("Tab");
    await expect(page.getByLabel(name, { exact: true })).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("The email or password is incorrect.");
});
