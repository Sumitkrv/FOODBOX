import { expect, test } from "@playwright/test";
import { accounts } from "./support/fixtures.js";
import { adminPaths, signIn } from "./support/helpers.js";

const cart = (page) => page.getByRole("dialog", { name: "Shopping cart" });
const selection = (page) => page.getByRole("region", { name: "Your selection" });

async function addPalakForTwoWithRoti(page) {
  await page.goto("/product/palak-paneer");
  await selection(page).getByRole("radio", { name: /^2 servings/ }).check();
  await selection(page).getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await expect(page.getByTestId("total")).toHaveText("₹537.00");
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(cart(page)).toContainText("₹537.00");
}

test("ISSUE-01: admin pages and data need an administrator session", async ({ page }) => {
  for (const path of adminPaths) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login$/);
  }
  const endpoints = ["overview", "orders", "products", "recipes", "ingredients", "add-ons", "categories", "media/settings", "reviews", "delivery-zones", "delivery-slots", "coupons"];
  for (const name of endpoints) expect((await page.request.get(`/api/v1/admin/${name}`)).status(), name).toBe(401);

  await signIn(page, accounts.visitor);
  for (const name of endpoints) expect((await page.request.get(`/api/v1/admin/${name}`)).status(), name).toBe(403);
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
});

test("ISSUE-01/09: administrators see live data or an honest unavailable state", async ({ page }) => {
  await signIn(page, accounts.admin);
  for (const path of adminPaths) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/pay_9281|FBX-28471|priya@email\.com|₹4\.2L|Sample operations|Top cities.*42%/i);
  }
  await page.goto("/admin/payments");
  // The ledger shows what is stored, which may be nothing. No record can be marked as paid by hand.
  await expect(page.getByRole("region", { name: "Payment totals" })).toContainText("They are not a bank settlement");
  await expect(page.getByRole("button", { name: /paid/i })).toHaveCount(0);
  await page.goto("/admin/inventory");
  await expect(page.getByRole("region", { name: "Ingredient stock" })).toBeVisible();
  await page.goto("/admin/catalogue");
  await expect(page).toHaveURL(/\/admin\/products$/);
});

test("ISSUE-02/05/08: servings and add-ons keep their price in the cart and after a refresh", async ({ page }) => {
  await addPalakForTwoWithRoti(page);
  await page.reload();
  await page.getByRole("button", { name: "Open cart" }).click();
  await expect(cart(page)).toContainText("2 servings");
  await expect(cart(page)).toContainText("₹498.00");
  await expect(cart(page)).toContainText("Extra Roti (4 pcs)");
  await expect(cart(page)).toContainText("₹39.00");
  await expect(cart(page).getByText("Estimated total").locator("..")).toContainText("₹537.00");
  await cart(page).getByRole("button", { name: "Increase Palak Paneer Kit quantity" }).click();
  await expect(cart(page)).toContainText("2 × ₹537.00");
  await expect(cart(page).getByText("Estimated total").locator("..")).toContainText("₹1,074.00");

  // The guest cart keeps choices, and nothing about a person or a session.
  const stored = await page.evaluate(() => ({ ...localStorage }));
  expect(Object.keys(stored).filter((key) => key !== "foodbox-theme")).toEqual(["foodbox-cart"]);
  expect(Object.keys(JSON.parse(stored["foodbox-cart"])).sort()).toEqual(["coupon", "held", "items", "version"]);
  expect(stored["foodbox-cart"]).not.toMatch(/token|email|phone|address/i);
  expect(await page.evaluate(() => document.cookie)).toBe("");
});

test("the cart drawer takes focus, closes on Escape, and returns focus", async ({ page }) => {
  await page.goto("/meal-kits");
  const open = page.getByRole("button", { name: "Open cart" });
  await open.click();
  await expect(cart(page)).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  expect(await cart(page).evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(cart(page)).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("ISSUE-03/08: checkout blocks a blank address and reconciles every amount", async ({ page }) => {
  await addPalakForTwoWithRoti(page);
  await cart(page).getByRole("link", { name: "Proceed to Checkout" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email address").fill(accounts.buyer);
  await page.getByLabel("Password", { exact: true }).fill("A local browser test password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/checkout$/);

  const next = page.getByRole("button", { name: "Continue to delivery time" });
  await expect(next).toBeDisabled();
  let writes = 0;
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/addresses")) writes += 1; });
  await page.getByRole("button", { name: "Add delivery address" }).click();
  await page.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByText("Enter the street or area.")).toBeVisible();
  await expect(page.getByText("Enter the PIN code.")).toBeVisible();
  await expect(page.getByLabel(/Recipient name/)).toBeFocused();
  await page.getByLabel(/Recipient name/).fill("Test Buyer");
  await page.getByLabel(/Phone number/).fill("90000 00000");
  await page.getByLabel(/Flat, house, or building/).fill("Flat 1");
  await page.getByLabel(/Street or area/).fill("   ");
  await page.getByLabel(/^City/).fill("Mumbai");
  await page.getByLabel(/^State/).fill("Maharashtra");
  await page.getByRole("textbox", { name: /PIN code/ }).fill("012345");
  await page.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByText("Enter a valid six-digit PIN code.")).toBeVisible();
  await expect(page.getByText("Enter the street or area.")).toBeVisible();
  await expect(next).toBeDisabled();
  expect(writes).toBe(0);

  await page.getByLabel(/Street or area/).fill("Example Street");
  await page.getByRole("textbox", { name: /PIN code/ }).fill("400001");
  await page.getByRole("button", { name: "Save address" }).click();
  await next.click();
  await page.getByRole("group", { name: "Day" }).getByRole("radio", { name: /Available/ }).check();
  await page.getByRole("radio", { name: /^6:00 pm to 8:00 pm/ }).check();
  await page.getByRole("button", { name: "Continue to review" }).click();

  const main = page.locator("main");
  await expect(main.getByRole("heading", { name: "Review your box" })).toBeVisible();
  for (const text of ["2 servings", "₹498.00", "+ Extra Roti (4 pcs)", "₹39.00", "₹40.00", "Reserve and continue · ₹577.00"]) await expect(main).toContainText(text);
  await page.getByRole("button", { name: /^Reserve and continue/ }).click();
  await expect(main).toContainText("Cash on delivery: you pay ₹577.00 when the box arrives.");
  await page.getByRole("button", { name: /Place order/ }).click();
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  await page.getByRole("link", { name: "View order details" }).click();
  await expect(main).toContainText("₹577.00");
  await expect(main).toContainText("+ Extra Roti (4 pcs)");
  await expect(main).toContainText("Pending collection");
});

test("ISSUE-04: unknown order references never show tracking data", async ({ page }) => {
  await page.goto("/track?order=QA-NONEXISTENT");
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, accounts.tracker);
  const claims = /verified|rider|gps|telemetry|estimated arrival|distance|on time|km left/i;
  await page.goto("/track?order=QA-NONEXISTENT");
  await expect(page.getByText("Enter the full order reference from your confirmation.")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(claims);
  await page.goto(`/track?order=FBX-${"0".repeat(32)}`);
  await expect(page.getByText("This order was not found.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Order timeline" })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(claims);
});

test("ISSUE-06: the dashboard needs a session and each tab shows its own content", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, accounts.dashboard);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Welcome back, dashboard!" })).toBeVisible();
  const heading = (name) => page.getByRole("heading", { name, level: 3 });
  for (const [tab, title] of [["Saved Addresses", "Saved addresses"], ["Favourite Meals", /favourite meals/i], ["Subscriptions", "Subscriptions"], ["Order History", "Order History"]]) {
    await page.getByRole("button", { name: tab }).click();
    await expect(heading(title)).toBeVisible();
    await expect(page.locator("main h3:visible").filter({ hasText: /order history|saved addresses|favourite meals|subscriptions/i })).toHaveCount(1);
  }
  for (const tab of ["Favourite Meals", "Subscriptions", "Saved Addresses"]) await page.getByRole("button", { name: tab }).click();
  await expect(heading("Saved addresses")).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/Amit|Lotus Apartments|₹450|FBX-28471/);
});

test("ISSUE-07: nutrition separates per-serving values from the kit and its extras", async ({ page }) => {
  await page.goto("/product/palak-paneer");
  const nutrition = page.getByRole("region", { name: "Nutrition" });
  const energy = nutrition.getByRole("row", { name: /^Energy/ }).getByRole("cell");
  await expect(energy).toHaveText(["320 kcal", "320 kcal"]);
  await selection(page).getByRole("radio", { name: /^2 servings/ }).check();
  await expect(nutrition.getByRole("columnheader")).toHaveText(["Nutrient", "Per serving", "Per kit (2 servings)"]);
  await expect(energy).toHaveText(["320 kcal", "640 kcal"]);
  // One extra roti pack has 110 kcal, but nobody entered its protein.
  await selection(page).getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await expect(energy).toHaveText(["320 kcal", "640 kcal", "750 kcal"]);
  await expect(nutrition.getByRole("row", { name: /^Protein/ }).getByRole("cell").last()).toHaveText("Not known");
});

test("ISSUE-26: the product total is shown in full at every serving size", async ({ page }) => {
  await page.goto("/product/palak-paneer");
  for (const [label, amount] of [["1 serving", "₹249.00"], ["4 servings", "₹996.00"]]) {
    await selection(page).getByRole("radio", { name: new RegExp(`^${label}`) }).check();
    const total = page.getByTestId("total");
    await expect(total).toHaveText(amount);
    await expect.poll(() => total.evaluate((node) => node.offsetWidth <= node.parentElement.clientWidth)).toBe(true);
  }
});

test("ISSUE-62: every meal in the homepage picture shows its price", async ({ page }) => {
  await page.goto("/");
  const hero = page.locator("section", { has: page.getByRole("heading", { level: 1 }) }).first();
  await expect(hero.getByText(/^\d+ min$/)).toHaveCount(4);
  await expect(hero.getByText(/^₹[\d,.]+$/)).toHaveCount(4);
  await expect(hero.getByText(/NaN|undefined/)).toHaveCount(0);
});

test("ISSUE-27: page titles are readable against their background", async ({ page }) => {
  for (const path of ["/contact", "/terms", "/privacy"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.locator("section", { has: page.locator("h1") }).first()
      .evaluate((node) => getComputedStyle(node).backgroundImage), path).toContain("linear-gradient");
  }
});

test("menu text is readable over pages that start dark, and after scrolling", async ({ page }) => {
  await page.goto("/login");
  const link = page.getByRole("navigation").first().getByRole("link", { name: "Sign in" });
  const colour = () => link.evaluate((element) => getComputedStyle(element).color);
  await expect.poll(colour).toMatch(/255, 255, 255|oklch\(1 |^#fff/);
  await page.mouse.wheel(0, 400);
  await expect.poll(colour).not.toMatch(/255, 255, 255|oklch\(1 |^#fff/);
});

test("hash links reach their section from another page", async ({ page }) => {
  await page.goto("/about");
  await page.getByRole("contentinfo").getByRole("link", { name: "How It Works" }).click();
  await expect(page.locator("#how-it-works")).toBeInViewport();
});

test("an unreachable API is reported instead of being replaced with sample data", async ({ page }) => {
  await page.route("**/api/v1/**", (route) => route.abort());
  await page.goto("/meal-kits");
  await expect(page.getByText("We couldn't reach FOODBOX. Try again.").first()).toBeVisible();
  await page.goto("/admin/orders");
  await expect(page.getByText("Your session could not be checked.")).toBeVisible();
});

test("the API reference works in the browser under the security headers", async ({ page }) => {
  const problems = [];
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto("/api/docs/");
  const health = page.locator("#operations-Health-getHealth");
  await health.getByRole("button").first().click();
  await health.getByRole("button", { name: "Try it out" }).click();
  await health.getByRole("button", { name: "Execute" }).click();
  await expect(health.locator(".live-responses-table")).toContainText("Service is operational.");
  expect(problems).toEqual([]);
});
