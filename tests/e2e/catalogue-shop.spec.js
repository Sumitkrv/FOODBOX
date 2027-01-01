import { expect, test } from "@playwright/test";
import { adminApi } from "./support/helpers.js";

const search = (page) => page.getByRole("combobox", { name: "Search meal kits" });
const found = (page, count) => expect(page.getByRole("heading", { level: 2, name: /^\d+ meals?$/ })).toHaveText(`${count} ${count === 1 ? "meal" : "meals"}`);
const results = (page) => page.getByRole("region", { name: /^\d+ meals?$/ });
const card = (page, name) => results(page).getByRole("heading", { level: 3, name });
const selection = (page) => page.getByRole("region", { name: "Your selection" });
const cart = (page) => page.getByRole("dialog", { name: "Shopping cart" });
const suggestion = (page, options) => page.getByRole("listbox", { name: "Suggestions" }).getByRole("option", options);
const chips = (page) => page.getByRole("list", { name: "Active choices" });

test("suggestions open a meal with the keyboard only, and Escape closes them", async ({ page }) => {
  await page.goto("/meal-kits");
  await search(page).fill("butter");
  await expect(suggestion(page, { name: "Paneer Butter Masala" })).toBeVisible();
  await expect(search(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(suggestion(page)).toHaveCount(0);
  await expect(search(page)).toBeFocused();

  await search(page).fill("butter ma");
  await expect(suggestion(page, { name: "Paneer Butter Masala" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(suggestion(page, { selected: true })).toHaveText(/Paneer Butter Masala/);
  await expect(search(page)).toHaveAttribute("aria-activedescendant", /paneer-butter-masala$/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/product\/paneer-butter-masala$/);
  await expect(page.getByRole("heading", { level: 1, name: "Paneer Butter Masala" })).toBeVisible();
});

test("a category suggestion opens the filtered menu", async ({ page }) => {
  await page.goto("/meal-kits");
  await search(page).fill("dal kits");
  await suggestion(page, { name: /Dal Kits/ }).click();
  await expect(page).toHaveURL(/\/meal-kits\?category=dal$/);
  await expect(chips(page)).toContainText("Dal Kits");
});

test("fast typing asks for suggestions once and shows only the last answer", async ({ page }) => {
  const asked = [];
  await page.route("**/products/suggestions?**", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    asked.push(q);
    // The first answer is slow and must not replace the one for the newer text.
    if (q === "pal") await new Promise((resolve) => { setTimeout(resolve, 1500); });
    await route.continue().catch(() => {});
  });
  // The clock of the page stands still between two keys, so a slow computer does not count as slow typing.
  await page.clock.install();
  async function typeFast(text) {
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    for (const key of text) {
      await search(page).press(key);
      await page.clock.runFor(30);
    }
    await page.clock.resume();
  }
  await page.goto("/meal-kits");
  await expect(search(page)).toBeVisible();
  await typeFast("pal");
  await expect.poll(() => asked).toEqual(["pal"]);
  await search(page).fill("");
  await typeFast("jeera");
  await expect(suggestion(page, { name: "Jeera Rice Pack" })).toBeVisible();
  await page.waitForTimeout(1600);
  await expect(suggestion(page, { name: "Jeera Rice Pack" })).toBeVisible();
  await expect(suggestion(page, { name: /Palak/ })).toHaveCount(0);
  expect(asked).toEqual(["pal", "jeera"]);
});

test("a small typing mistake still finds the meal and says so", async ({ page }) => {
  await page.goto("/meal-kits?q=panner");
  await expect(card(page, "Palak Paneer Kit")).toBeVisible();
  await expect(page.getByText(/Nothing on the menu matches “panner”/)).toBeVisible();
  await page.goto("/meal-kits?q=palk");
  await expect(card(page, "Palak Paneer Kit"), "not the packs, which are one letter away too").toBeVisible();
  await page.goto("/meal-kits?q=sushi");
  await expect(page.getByRole("heading", { name: "No meal matches all of this" })).toBeVisible();
  await expect(results(page).getByRole("heading", { level: 3 })).toHaveCount(0);
});

test("recent searches stay on the device, can be used again, and can be removed", async ({ page }) => {
  await page.goto("/meal-kits");
  for (const words of ["dal", "paneer"]) {
    await search(page).fill(words);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`q=${words}`));
  }
  await page.goto("/meal-kits");
  await search(page).focus();
  const recent = page.getByRole("heading", { name: "Recent searches on this device" });
  await expect(recent).toBeVisible();
  await page.getByRole("button", { name: "Remove “paneer” from recent searches" }).click();
  await expect(page.getByRole("button", { name: "paneer", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "dal", exact: true }).click();
  await expect(page).toHaveURL(/q=dal/);
  await page.getByRole("button", { name: "Clear search" }).click();
  await search(page).focus();
  await recent.locator("..").getByRole("button", { name: "Clear all" }).click();
  await expect(recent).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("foodbox-recent-searches"))).toBeNull();

  await page.evaluate(() => localStorage.setItem("foodbox-recent-searches", "{damaged"));
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("filters combine, survive a refresh, and follow Back", async ({ page }) => {
  await page.goto("/meal-kits");
  const panel = page.getByRole("complementary", { name: "Filters" });
  await panel.getByRole("checkbox", { name: /^Vegetarian/ }).check();
  await found(page, 3);
  await panel.getByRole("checkbox", { name: /^Easy/ }).check();
  await found(page, 2);
  await panel.getByRole("textbox", { name: "Highest (₹)" }).fill("100");
  await page.keyboard.press("Enter");
  await found(page, 1);
  await expect(card(page, "Jeera Rice Pack")).toBeVisible();
  await expect(page).toHaveURL(/diet=vegetarian&difficulty=easy&maxPrice=100$/);

  await page.reload();
  await found(page, 1);
  await expect(panel.getByRole("checkbox", { name: /^Vegetarian/ })).toBeChecked();
  await expect(chips(page).getByRole("button")).toHaveText(["Vegetarian", "Easy", "Up to ₹100.00", "Clear all"]);

  await page.goBack();
  await found(page, 2);
  await expect(panel.getByRole("textbox", { name: "Highest (₹)" })).toHaveValue("");
  await chips(page).getByRole("button", { name: "Remove Easy" }).click();
  await found(page, 3);

  await card(page, "Palak Paneer Kit").click();
  await expect(page).toHaveURL(/\/product\/palak-paneer/);
  await page.goBack();
  await found(page, 3);
  await chips(page).getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/meal-kits$/);
});

test("leaving out an allergen also leaves out meals nobody reviewed, and promises nothing", async ({ page }) => {
  await page.goto("/meal-kits?excludeAllergen=milk");
  await found(page, 1);
  await expect(card(page, "Jeera Rice Pack")).toBeVisible();
  await expect(chips(page)).toContainText("Without milk");
  await expect(page.getByRole("complementary", { name: "Filters" })).toContainText("no promise that a meal is safe for you");
});

test("sorting and pages work together and never repeat a meal", async ({ page }) => {
  await page.goto("/meal-kits");
  await page.getByLabel("Sort by").selectOption("price_asc");
  await expect(page).toHaveURL(/sort=price_asc/);
  const names = () => results(page).getByRole("heading", { level: 3 }).allTextContents();
  // The earlier list stays visible until the sorted one arrives, so wait for the cheapest meal.
  await expect(results(page).getByRole("heading", { level: 3 }).first()).toHaveText("Fresh Roti Pack (6)");
  await expect(results(page).getByRole("heading", { level: 3 })).toHaveCount(12);
  const first = await names();
  await page.getByRole("navigation", { name: "Pages" }).getByRole("link", { name: "Page 2" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("link", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
  await expect.poll(async () => (await names()).filter((name) => first.includes(name))).toEqual([]);
  await page.goto("/meal-kits?page=99");
  await expect(page).toHaveURL(/page=2$/);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the filter drawer collects choices, applies them together, and returns focus", async ({ page }) => {
    await page.goto("/meal-kits");
    const open = page.getByRole("button", { name: /^Filters/ });
    await open.click();
    const drawer = page.getByRole("dialog", { name: /Filters/ });
    await expect(drawer).toBeVisible();
    await drawer.getByText("Vegetarian", { exact: true }).click();
    await expect(page).toHaveURL(/\/meal-kits$/);
    await drawer.getByRole("button", { name: "Show 3 meals" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL(/diet=vegetarian/);
    await expect(open).toHaveText(/Filters \(1\)/);
    await open.click();
    await drawer.getByRole("button", { name: "Clear all" }).click();
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(page, "closing without applying keeps the filters").toHaveURL(/diet=vegetarian/);
  });

  test("the price and the button stay in reach while scrolling a product", async ({ page }) => {
    await page.goto("/product/palak-paneer");
    const summary = page.getByRole("region", { name: "Selection summary" });
    await page.getByRole("heading", { name: "Simple Cooking Steps" }).scrollIntoViewIfNeeded();
    await expect(summary).toContainText("₹249.00");
    await expect(summary.getByRole("button", { name: "Add to Box" })).toBeInViewport();
    await selection(page).getByRole("button", { name: "Add to Box" }).scrollIntoViewIfNeeded();
    await expect(summary).toHaveCount(0);
  });
});

test("size, extras, and kits make one price that the API confirms", async ({ page }) => {
  await page.goto("/product/paneer-butter-masala");
  const total = page.getByTestId("total");
  await selection(page).getByRole("radio", { name: /^2 servings/ }).check();
  await expect(total).toHaveText("₹538.00");
  await selection(page).getByRole("button", { name: "Add Extra Paneer (100g)" }).click();
  await selection(page).getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await selection(page).getByRole("button", { name: "More: Extra Roti (4 pcs) per kit" }).click();
  await selection(page).getByRole("button", { name: "More: Number of kits" }).click();
  // (538 + 79 + 2 × 39) × 2
  await expect(total).toHaveText("₹1,390.00");
  await expect(selection(page)).toContainText("2 × 2 servings = 4 servings");
  await expect(page.getByText(/Price checked at/)).toBeVisible();
  await expect(total).toHaveText("₹1,390.00");

  // Extra paneer is offered only with two servings.
  await selection(page).getByRole("radio", { name: /^4 servings/ }).check();
  await expect(page.getByText("Extra Paneer (100g) was removed, because it is not offered with “4 servings”.")).toBeVisible();
  await expect(total).toHaveText("₹2,308.00");
  await expect(page.getByRole("region", { name: "Ingredients" })).toContainText("800 g");
});

test("different selections of one meal stay separate lines after a refresh", async ({ page }) => {
  await page.goto("/product/palak-paneer?size=KIT-PALAK-PANEER-2");
  await expect(selection(page).getByRole("radio", { name: /^2 servings/ })).toBeChecked();
  const add = selection(page).getByRole("button", { name: "Add to Box" });
  await add.click();
  await expect(cart(page)).toContainText("1 selection");
  await page.keyboard.press("Escape");
  await selection(page).getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await add.click();
  await expect(cart(page)).toContainText("2 selections");
  await page.keyboard.press("Escape");
  await add.click();
  await expect(cart(page), "the same selection again only raises its quantity").toContainText("2 × ₹537.00");
  await page.reload();
  await page.getByRole("button", { name: "Open cart" }).click();
  await expect(cart(page)).toContainText("2 selections");
  await expect(cart(page)).toContainText("+ Extra Roti (4 pcs)");
  // 498 + 2 × 537
  await expect(cart(page).getByText("Estimated total").locator("..")).toContainText("₹1,572.00");
});

test("a card never adds a serving size that the customer did not choose", async ({ page }) => {
  await page.goto("/meal-kits?q=palak");
  await expect(card(page, "Palak Paneer Kit")).toBeVisible();
  await results(page).getByRole("link", { name: /Choose size/i }).first().click();
  await expect(page).toHaveURL(/\/product\/palak-paneer/);
  await expect(cart(page)).toHaveCount(0);
});

test("a price that changes while the page is open must be accepted before it reaches the cart", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  const [product] = await admin("GET", "/products?q=Test Price Thali");
  await page.goto("/product/test-price");
  await expect(page.getByText(/Price checked at/)).toBeVisible();
  await expect(page.getByTestId("total")).toHaveText("₹498.00");
  await admin("PATCH", `/products/${product.id}`, { version: product.version, variants: [{ id: product.variants[0].id, label: "For two", servings: 2, priceMinor: 52800, enabled: true }] });

  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  const notice = page.getByRole("alert").filter({ hasText: "This meal changed while you were looking at it" });
  await expect(notice).toContainText("“For two” now costs ₹528.00 instead of ₹498.00.");
  await expect(cart(page)).toHaveCount(0);
  await expect(selection(page).getByRole("button", { name: "Review the changes" })).toBeDisabled();
  await notice.getByRole("button", { name: "Continue with the new details" }).click();
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(cart(page)).toContainText("₹528.00");
});

test("a meal taken off the menu cannot be added, and disappears from the menu", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  const [product] = await admin("GET", "/products?q=Test Removal Thali");
  await page.goto("/product/test-removal");
  await expect(page.getByText(/Price checked at/)).toBeVisible();
  await admin("POST", `/products/${product.id}/unpublish`, { version: product.version });
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(page.getByRole("heading", { name: "This meal just left the menu" })).toBeVisible();
  await expect(cart(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "We couldn't find this meal" })).toBeVisible();
  await page.goto("/meal-kits?q=removal");
  await expect(card(page, "Test Removal Thali")).toHaveCount(0);
  expect((await page.request.get("/api/v1/products/test-removal")).status()).toBe(404);
});

test("related meals give a true reason and never include the meal itself", async ({ page }) => {
  await page.goto("/product/palak-paneer");
  const related = page.getByRole("region", { name: "You may also like" });
  await expect(related.getByRole("heading", { level: 3, name: "Paneer Butter Masala" })).toBeVisible();
  await expect(related).toContainText("Also in Paneer Kits");
  await expect(related.getByRole("heading", { level: 3, name: "Palak Paneer Kit" })).toHaveCount(0);
  await related.getByRole("heading", { level: 3, name: "Paneer Butter Masala" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Paneer Butter Masala" })).toBeVisible();
});

test("pictures can be changed and enlarged with the keyboard", async ({ page }) => {
  await page.goto("/product/palak-paneer");
  const gallery = page.getByRole("region", { name: "Pictures of Palak Paneer Kit" });
  await gallery.getByRole("button", { name: "Next picture" }).click();
  await expect(gallery.getByRole("img", { name: "Rotis on a plate" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(gallery.getByRole("img", { name: "Palak paneer in a bowl" })).toBeVisible();
  const enlarge = gallery.getByRole("button", { name: "Show the picture larger" });
  await enlarge.click();
  await expect(page.getByRole("dialog", { name: "Pictures of Palak Paneer Kit" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Pictures of Palak Paneer Kit" })).toHaveCount(0);
  await expect(enlarge).toBeFocused();
});
