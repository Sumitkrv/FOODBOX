import { expect, test } from "@playwright/test";
import { accounts } from "./support/fixtures.js";
import { addToCart, adminPaths, signIn } from "./support/helpers.js";

const publicPaths = ["/", "/meal-kits", "/meal-kits?category=paneer&q=paneer", "/meal-kits?maxPrice=1", "/product/palak-paneer", "/product/family-feast", "/cart", "/about", "/contact",
  "/login", "/register", "/forgot-password", "/resend-verification", "/verify-email", "/reset-password", "/terms", "/privacy", "/404", "/no-such-page"];
const customerPaths = ["/dashboard", "/dashboard/security", "/checkout", "/track"];

// Claims removed in Phase 1 because nothing in the business or the code supports them.
const unsupported = /50K\+|50,000\+|12K\+|12,000\+|25\+ (indian )?cities|cities served|#1 home|under 60 min|4\.[89]\s*(★|\/ 5)|free delivery|first box is on us|40% off|cancel anytime|live gps|michelin|100% organic|carbon offset|pci-dss|gdpr|£|98765 43210|foodbox\.in|pvt\. ltd|guarantee/i;

async function sweep(page, paths) {
  const problems = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.location().url.startsWith(new URL(page.url()).origin)) problems.push(`${page.url()} console: ${message.text()} ${message.location().url}`);
  });
  page.on("pageerror", (error) => problems.push(`${page.url()} exception: ${error.message}`));
  for (const path of paths) {
    await page.goto(path);
    await expect(page.locator("h1, h2").first(), path).toBeVisible();
    await expect(page.locator("[role=status]").filter({ hasText: /^(Loading|Checking)/ }), path).toHaveCount(0);
    // Reveal whileInView content before measuring.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 700) { window.scrollTo(0, y); await new Promise((done) => setTimeout(done, 25)); }
    });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) problems.push(`${path} overflows horizontally by ${overflow}px`);
    if (await page.locator('a[href="#"]').count()) problems.push(`${path} has placeholder links`);
    const unnamed = await page.locator("button:visible, a[href]:visible").evaluateAll((nodes) => nodes
      .filter((node) => !node.textContent.trim() && !node.getAttribute("aria-label") && !node.querySelector("img[alt]:not([alt=''])")).map((node) => node.outerHTML.slice(0, 120)));
    if (unnamed.length) problems.push(`${path} has unnamed controls: ${unnamed.join(" | ")}`);
    const claim = (await page.locator("body").innerText()).match(unsupported);
    if (claim) problems.push(`${path} shows an unsupported claim: ${claim[0]}`);
  }
  return problems.filter((text) => !/status of 401/.test(text)); // Signed-out session probe.
}

// Long lists are swept in two halves, because every page is loaded and scrolled to its end.
const halves = (paths) => [["first", paths.slice(0, paths.length / 2)], ["second", paths.slice(paths.length / 2)]];

for (const [name, paths] of halves(publicPaths)) {
  test(`public routes render without errors, overflow, or unsupported claims, ${name} half`, async ({ page }) => {
    expect(await sweep(page, paths)).toEqual([]);
  });
}

test("a full cart page and drawer fit the screen", async ({ page }) => {
  await page.goto("/");
  for (const [slug, size, addOns] of [["palak-paneer", "KIT-PALAK-PANEER-2", [{ addOnId: "extra-roti", quantity: 1 }]], ["family-feast"]]) await addToCart(page, slug, { size, addOns });
  expect(await sweep(page, ["/cart"])).toEqual([]);
  await expect(page.getByRole("list", { name: "Selections" }).getByRole("heading", { level: 2 })).toHaveCount(2);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: "Open cart" }).click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart" });
  await expect(drawer.getByRole("link", { name: "View full cart" })).toBeInViewport({ ratio: 1 });
  expect(await drawer.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test("customer routes render without errors or overflow", async ({ page }) => {
  await signIn(page, accounts.visitor);
  expect(await sweep(page, customerPaths)).toEqual([]);
});

test("delivery agent routes render without errors or overflow", async ({ page }) => {
  await signIn(page, accounts.agent);
  expect(await sweep(page, ["/delivery", "/dashboard/security"])).toEqual([]);
});

for (const [name, paths] of halves(adminPaths)) {
  test(`admin routes render without errors or overflow, ${name} half`, async ({ page }) => {
    await signIn(page, accounts.admin);
    expect(await sweep(page, paths)).toEqual([]);
  });
}
