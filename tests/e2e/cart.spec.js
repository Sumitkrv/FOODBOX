import { expect, test } from "@playwright/test";
import { accounts, origin } from "./support/fixtures.js";
import { addToAccount, addToCart, adminApi, answer, send, signIn, signInOnPage } from "./support/helpers.js";

const drawer = (page) => page.getByRole("dialog", { name: "Shopping cart" });
const selection = (page) => page.getByRole("region", { name: "Your selection" });
const line = (page, name) => page.getByRole("list", { name: "Selections" }).getByRole("listitem", { name, exact: true });
const summary = (page) => page.getByRole("complementary", { name: "Cart summary" });
const amount = (page, label) => summary(page).getByText(label, { exact: true }).locator("..").locator("dd");
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("foodbox-cart")));
const day = 86_400_000;
const roti = [{ addOnId: "extra-roti", quantity: 1 }], palakForTwo = "KIT-PALAK-PANEER-2";

async function choosePalakWithRoti(page) {
  await page.goto("/product/palak-paneer");
  await selection(page).getByRole("radio", { name: /^2 servings/ }).check();
  await selection(page).getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await expect(page.getByTestId("total")).toHaveText("₹537.00");
}
const newCoupon = (fields) => ({ discountType: "percentage", discountBasisPoints: 1000, minimumSubtotalMinor: 0, startsAt: new Date(Date.now() - 2 * day), expiresAt: new Date(Date.now() + 2 * day), state: "active", ...fields });
const comeBack = (page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("flow 1: a guest cart keeps size, extras, and price after a refresh", async ({ page }) => {
  await choosePalakWithRoti(page);
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(drawer(page)).toContainText("₹537.00");
  await drawer(page).getByRole("link", { name: "View full cart" }).click();
  await expect(page).toHaveURL(/\/cart$/);
  for (const visit of ["first", "after a refresh"]) {
    await expect(page.getByText("1 kit in 1 selection"), visit).toBeVisible();
    await expect(line(page, "Palak Paneer Kit")).toContainText("2 servings");
    for (const text of ["₹498.00", "Extra Roti (4 pcs)", "₹39.00", "Available"]) await expect(line(page, "Palak Paneer Kit"), visit).toContainText(text);
    await expect(amount(page, "Estimated total")).toHaveText("₹537.00");
    if (visit === "first") await page.reload();
  }
  await expect(page.getByRole("button", { name: "Open cart" })).toContainText("1");
});

test("a damaged saved cart is reported, and the readable part stays", async ({ page }) => {
  await page.goto("/");
  await addToCart(page, "palak-paneer", { size: palakForTwo });
  await page.evaluate(() => {
    const cart = JSON.parse(localStorage.getItem("foodbox-cart"));
    localStorage.setItem("foodbox-cart", JSON.stringify({ ...cart, items: [...cart.items, { productId: "broken" }] }));
  });
  await page.goto("/cart");
  await expect(page.getByText(/could not be read/)).toBeVisible();
  await expect(line(page, "Palak Paneer Kit")).toContainText("₹498.00");
  await page.evaluate(() => localStorage.setItem("foodbox-cart", "{broken"));
  await page.reload();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
  await expect(page.getByText(/could not be read/)).toBeVisible();
});

test("flow 2: signing in joins the guest cart with the saved cart exactly once", async ({ page, browser }) => {
  const other = await (await browser.newContext({ baseURL: origin })).newPage();
  await signIn(other, accounts.merging);
  await addToAccount(other, "palak-paneer", { size: palakForTwo, addOns: roti });

  await choosePalakWithRoti(page);
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(drawer(page)).toContainText("₹537.00");
  await addToCart(page, "jeera-rice");
  await page.goto("/login");
  await signInOnPage(page, accounts.merging);
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto("/cart");
  await expect(page.getByText("3 kits in 2 selections")).toBeVisible();
  await expect(line(page, "Palak Paneer Kit")).toContainText("₹1,074.00");
  expect((await saved(page)).items).toEqual([]);
  await page.reload();
  await expect(page.getByText("3 kits in 2 selections")).toBeVisible();
});

test("a merge whose answer gets lost is repeated without adding anything twice", async ({ page }) => {
  await page.goto("/login");
  await addToCart(page, "palak-paneer", { size: palakForTwo, quantity: 2 });
  await page.reload();
  const keys = [];
  await page.route("**/api/v1/cart/merge", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    // The API does its work, and only the first answer never arrives.
    if (keys.length > 1) return route.continue();
    await route.fetch();
    return route.abort();
  });
  await signInOnPage(page, accounts.lostreply);
  await expect(page).not.toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Open cart" }).click();
  const problem = drawer(page).getByRole("alert").filter({ hasText: "are not in your account yet" });
  await expect(problem).toContainText("2 × Palak Paneer Kit");
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(problem).toHaveCount(0);
  await expect(drawer(page)).toContainText("2 × ₹498.00");
  expect([keys.length, new Set(keys).size]).toEqual([2, 1]);
  expect((await saved(page)).held).toEqual({});
});

test("a selection that does not fit the saved cart is kept and explained", async ({ page, browser }) => {
  const other = await (await browser.newContext({ baseURL: origin })).newPage();
  await signIn(other, accounts.limited);
  await addToAccount(other, "palak-paneer", { size: palakForTwo, quantity: 25 });
  await page.goto("/login");
  await addToCart(page, "palak-paneer", { size: palakForTwo, quantity: 2 });
  await page.reload();
  await signInOnPage(page, accounts.limited);
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto("/cart");
  const kept = page.getByRole("region", { name: "Selections that could not be added" });
  await expect(kept).toContainText("2 × Palak Paneer Kit");
  await expect(page.getByText("25 kits in 1 selection")).toBeVisible();
  await page.reload();
  await expect(kept, "it is still there after a refresh").toContainText("2 × Palak Paneer Kit");
  await line(page, "Palak Paneer Kit").getByRole("textbox").fill("20");
  await line(page, "Palak Paneer Kit").getByRole("textbox").press("Enter");
  await expect(page.getByText("20 kits in 1 selection")).toBeVisible();
  await expect(amount(page, "Estimated total")).toHaveText("₹9,960.00");
  await kept.getByRole("button", { name: "Try to add Palak Paneer Kit again" }).click();
  await expect(kept).toHaveCount(0);
  await expect(page.getByText("22 kits in 1 selection")).toBeVisible();
});

test("flow 3: a second device sees the change, and an old page does not overwrite it", async ({ page, browser }) => {
  await signIn(page, accounts.twodevices);
  await addToAccount(page, "palak-paneer", { size: palakForTwo, addOns: roti });
  const second = await (await browser.newContext({ baseURL: origin })).newPage();
  await signIn(second, accounts.twodevices);
  await Promise.all([page.goto("/cart"), second.goto("/cart")]);
  await expect(line(second, "Palak Paneer Kit")).toContainText("₹537.00");
  await expect(line(page, "Palak Paneer Kit")).toBeVisible();

  await line(page, "Palak Paneer Kit").getByRole("button", { name: "Increase Palak Paneer Kit quantity" }).click();
  await expect(amount(page, "Estimated total")).toHaveText("₹1,074.00");
  await comeBack(second);
  await expect(amount(second, "Estimated total")).toHaveText("₹1,074.00");

  await addToAccount(second, "jeera-rice");
  await line(page, "Palak Paneer Kit").getByRole("button", { name: "Increase Palak Paneer Kit quantity" }).click();
  const problem = page.getByRole("alert").filter({ hasText: /changed/i });
  await expect(problem).toBeVisible();
  await expect(line(page, "Jeera Rice Pack"), "the page shows what the other device added").toBeVisible();
  await problem.getByRole("button", { name: "Try the change again" }).click();
  await expect(page.getByText("4 kits in 2 selections")).toBeVisible();
});

test("flow 4: quantity, price, and stock stay together, and too many kits are refused", async ({ page }) => {
  await page.goto("/");
  await addToCart(page, "test-stock");
  await page.goto("/cart");
  const meal = line(page, "Test Stock Thali");
  await meal.getByRole("button", { name: "Increase Test Stock Thali quantity" }).click();
  await expect(amount(page, "Estimated total")).toHaveText("₹800.00");
  await expect(meal.getByRole("button", { name: "Increase Test Stock Thali quantity" }), "250 g are enough for two boxes").toBeDisabled();
  await meal.getByRole("textbox").fill("3");
  await meal.getByRole("textbox").press("Enter");
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(meal.getByRole("textbox")).toHaveValue("2");
  await meal.getByRole("textbox").fill("26");
  await meal.getByRole("textbox").press("Enter");
  await expect(meal).toContainText("Enter 1 to 25.");
  expect((await saved(page)).items[0].quantity).toBe(2);
});

test("two meals that share an ingredient are checked together", async ({ page }) => {
  await page.goto("/");
  await addToCart(page, "test-stock", { quantity: 2 });
  await addToCart(page, "test-stock", { quantity: 1, addOns: [{ addOnId: "test-herb-bunch", quantity: 1 }] });
  await page.goto("/cart");
  await expect(page.getByRole("button", { name: /Review your selections first|Proceed to Checkout/ })).toBeDisabled();
  await expect(page.locator("main, body").first()).toContainText(/Not enough stock|same ingredient|share/i);
});

test("a line can be edited, removed, and the cart cleared only after a question", async ({ page }) => {
  await page.goto("/");
  await addToCart(page, "palak-paneer", { size: palakForTwo });
  await addToCart(page, "jeera-rice");
  await page.goto("/cart");
  await line(page, "Palak Paneer Kit").getByRole("button", { name: "Edit Palak Paneer Kit" }).click();
  const dialog = page.getByRole("dialog", { name: "Change Palak Paneer Kit" });
  await expect(dialog.getByRole("radio", { name: /^2 servings/ })).toBeChecked();
  await dialog.getByRole("radio", { name: /^4 servings/ }).check();
  await dialog.getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(line(page, "Palak Paneer Kit")).toContainText("₹1,035.00");
  await line(page, "Palak Paneer Kit").getByRole("button", { name: "Remove Palak Paneer Kit" }).click();
  await expect(line(page, "Palak Paneer Kit")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear cart" }).click();
  const question = page.getByRole("dialog", { name: "Clear the cart?" });
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByRole("list", { name: "Selections" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: "Clear cart" }).click();
  await question.getByRole("button", { name: "Clear everything" }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
});

test("flow 5: a coupon gives the same amounts everywhere and is checked again after each change", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  await admin("POST", "/coupons", newCoupon({ code: "E2ETEN", minimumSubtotalMinor: 50_000 }));
  // As a guest first: the answer is a preview.
  await choosePalakWithRoti(page);
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(drawer(page)).toContainText("₹537.00");
  await page.goto("/cart");
  await summary(page).getByLabel("Coupon code").fill("no-such-code");
  await summary(page).getByRole("button", { name: "Apply" }).click();
  await expect(summary(page).getByRole("alert")).toBeVisible();
  await summary(page).getByLabel("Coupon code").fill("e2eten");
  await summary(page).getByRole("button", { name: "Apply" }).click();
  const amounts = async (when) => {
    await expect(amount(page, "Subtotal"), when).toHaveText("₹537.00");
    await expect(amount(page, "Discount"), when).toHaveText("−₹53.70");
    await expect(amount(page, "Estimated total"), when).toHaveText("₹483.30");
  };
  await amounts("guest");
  await page.reload();
  await amounts("after a refresh");

  await page.goto("/login");
  await signInOnPage(page, accounts.bargain);
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto("/cart");
  await amounts("after signing in");
  const view = await answer(await page.request.get("/api/v1/cart"));
  expect(view.pricing).toMatchObject({ subtotalMinor: 53700, discountMinor: 5370, totalMinor: 48330 });

  // Without the extra, the cart is below the minimum.
  await line(page, "Palak Paneer Kit").getByRole("button", { name: "Edit Palak Paneer Kit" }).click();
  const dialog = page.getByRole("dialog", { name: "Change Palak Paneer Kit" });
  await dialog.getByRole("button", { name: /^(Remove|Fewer:?|Decrease) Extra Roti/ }).first().click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(summary(page)).toContainText("Not applied");
  await expect(amount(page, "Estimated total")).toHaveText("₹498.00");
  await line(page, "Palak Paneer Kit").getByRole("button", { name: "Increase Palak Paneer Kit quantity" }).click();
  await expect(summary(page)).toContainText("Applied");
  await expect(amount(page, "Estimated total")).toHaveText("₹896.40");
  await summary(page).getByRole("button", { name: "Remove coupon" }).click();
  await expect(amount(page, "Estimated total")).toHaveText("₹996.00");
});

test("flow 6: a coupon that ends while it is in the cart stops counting and says so", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  const coupon = await admin("POST", "/coupons", newCoupon({ code: "E2EENDS" }));
  await signIn(page, accounts.expired);
  await addToAccount(page, "palak-paneer", { size: palakForTwo });
  await page.goto("/cart");
  await summary(page).getByLabel("Coupon code").fill("E2EENDS");
  await summary(page).getByRole("button", { name: "Apply" }).click();
  await expect(amount(page, "Estimated total")).toHaveText("₹448.20");
  await admin("PATCH", `/coupons/${coupon.id}`, { version: coupon.version, expiresAt: new Date(Date.now() - 60_000) });
  await comeBack(page);
  await expect(summary(page).getByRole("alert")).toContainText(/expired|ended/i);
  await expect(amount(page, "Estimated total")).toHaveText("₹498.00");
});

test("flow 7: a visitor saves a meal, signs in, finds it again, and moves it to the cart", async ({ page }) => {
  await page.goto("/product/test-review");
  await page.getByRole("button", { name: "Save Test Review Thali to wishlist" }).first().click();
  await expect(page).toHaveURL(/\/login$/);
  await signInOnPage(page, accounts.saver);
  await expect(page).toHaveURL(/\/product\/test-review$/);
  const heart = page.getByRole("button", { name: "Remove Test Review Thali from wishlist" }).first();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(heart).toBeVisible();

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Favourite Meals" }).click();
  const list = page.getByRole("region", { name: /^Favourite Meals/ });
  await list.getByRole("link", { name: "Test Review Thali" }).click();
  await expect(page).toHaveURL(/\/product\/test-review$/);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Favourite Meals" }).click();
  await list.getByRole("button", { name: "Move Test Review Thali to the cart" }).click();
  await expect(drawer(page)).toContainText("Test Review Thali");
  await page.keyboard.press("Escape");
  await expect(list).toContainText("Save meal kits from the catalogue");

  // And back again, with the extras.
  await page.goto("/cart");
  await page.getByRole("button", { name: "Save Test Review Thali for later" }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
  expect((await answer(await page.request.get("/api/v1/wishlist"))).map(({ name }) => name)).toEqual(["Test Review Thali"]);
});

test("flow 8: an administrator creates a coupon with the form, and a customer uses it", async ({ page, browser }) => {
  await signIn(page, accounts.admin);
  await page.goto("/admin/coupons");
  await page.getByRole("link", { name: "New coupon" }).click();
  await page.getByRole("button", { name: "Create coupon" }).click();
  await expect(page.getByText("Enter a percentage from 0.01 to 100.")).toBeVisible();
  await page.getByLabel(/^Code/).fill("e2elaunch");
  await page.getByLabel(/^Percentage/).fill("12.5");
  await page.getByLabel(/^Highest discount/).fill("50");
  await expect(page.getByText(/Discount ₹50\.00, so the customer pays ₹450\.00\./)).toBeVisible();
  await page.getByRole("searchbox", { name: "Add a product" }).fill("palak");
  await page.getByRole("button", { name: /^\+ Palak Paneer Kit/ }).click();
  const local = (time) => new Date(time + 5.5 * 3_600_000).toISOString().slice(0, 16);
  await page.getByLabel(/^Starts/).fill(local(Date.now() - day));
  await page.getByLabel(/^Ends/).fill(local(Date.now() + 5 * day));
  await page.getByLabel(/^Uses in total/).fill("10");
  await page.getByRole("button", { name: "Create coupon" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "E2ELAUNCH" })).toBeVisible();
  await expect(page.getByText("0 orders of 10")).toBeVisible();

  const buyer = await (await browser.newContext({ baseURL: origin })).newPage();
  await signIn(buyer, accounts.launch);
  await addToAccount(buyer, "palak-paneer", { size: palakForTwo });
  await addToAccount(buyer, "jeera-rice");
  await buyer.goto("/cart");
  const apply = async () => { await summary(buyer).getByLabel("Coupon code").fill("E2ELAUNCH"); await summary(buyer).getByRole("button", { name: "Apply" }).click(); };
  await apply();
  await expect(summary(buyer).getByRole("alert"), "it is not active yet").toBeVisible();
  await page.getByRole("button", { name: "Activate" }).click();
  await expect(page.getByText("Activated.")).toBeVisible();
  await apply();
  await expect(amount(buyer, "Discount"), "12.5% of 498 would be more than the maximum").toHaveText("−₹50.00");

  await page.getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByText("Deactivated. Nobody can use it now.")).toBeVisible();
  await comeBack(buyer);
  await expect(summary(buyer)).toContainText("Not applied");
  await page.goto("/admin/coupons?q=E2ELAUNCH");
  await expect(page.getByRole("listitem").filter({ hasText: "E2ELAUNCH" })).toContainText("12.5% off, at most ₹50.00");
});

test("flow 9: a changed price stops the checkout until the customer accepts it", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  const [product] = await admin("GET", "/products?q=Test Review Thali");
  await page.goto("/product/test-review");
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(drawer(page)).toContainText("₹498.00");
  await admin("PATCH", `/products/${product.id}`, { version: product.version, variants: [{ id: product.variants[0].id, label: "For two", servings: 2, priceMinor: 52800, enabled: true }] });
  await page.goto("/cart");
  const meal = line(page, "Test Review Thali");
  await expect(meal).toContainText("The price changed from ₹498.00 to ₹528.00 per kit after you added it.");
  await expect(amount(page, "So far, not final"), "the sum does not look like the final one").toHaveText("₹528.00");
  await expect(page.getByRole("button", { name: "Review your selections first" })).toBeDisabled();
  await meal.getByRole("button", { name: "Accept the new price" }).click();
  await expect(meal).toContainText("Available");
  await expect(summary(page).getByRole("link", { name: "Proceed to Checkout" })).toBeVisible();
});

test("a meal that left the menu stays visible in the cart but shows no draft content", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  const [product] = await admin("GET", "/products?q=Test Gone Thali");
  await page.goto("/product/test-gone");
  await selection(page).getByRole("button", { name: "Add to Box" }).click();
  await expect(drawer(page)).toContainText("Test Gone Thali");
  await admin("POST", `/products/${product.id}/unpublish`, { version: product.version });
  await page.goto("/cart");
  await expect(page.getByText("No longer offered", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Review your selections first" })).toBeDisabled();
  await page.getByRole("button", { name: /^Remove (?!coupon)/ }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
});

test("flow 10: customers cannot open or call the coupon administration", async ({ page }) => {
  await signIn(page, accounts.visitor);
  await page.goto("/admin/coupons");
  await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
  expect((await send(page, "POST", "/admin/coupons", newCoupon({ code: "MINE" }))).status()).toBe(403);
  expect((await send(page, "POST", "/admin/coupons/preview", { discountType: "fixed", amountMinor: 100, minimumSubtotalMinor: 0, sampleMinor: 100 })).status()).toBe(403);
});

test("flow 11: the next person on this computer sees nothing of the one before", async ({ page }) => {
  await page.goto("/login");
  await signInOnPage(page, accounts.leaving);
  await expect(page).not.toHaveURL(/\/login$/);
  await addToAccount(page, "palak-paneer", { size: palakForTwo, addOns: roti });
  await answer(await send(page, "PUT", `/wishlist/items/${(await answer(await page.request.get("/api/v1/products/palak-paneer"))).id}`));
  await page.goto("/cart");
  await expect(line(page, "Palak Paneer Kit")).toBeVisible();
  // Without a reload in between, so that anything kept in memory would show.
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Open cart" }).click();
  await expect(drawer(page)).toContainText(/empty/i);
  await expect(drawer(page)).not.toContainText("Palak");
  await page.keyboard.press("Escape");
  expect(JSON.stringify(await saved(page) ?? {})).not.toContain("KIT-PALAK");

  let seen = "";
  await page.exposeFunction("note", (text) => { seen += text; });
  await page.evaluate(() => new MutationObserver(() => { if (/Palak Paneer Kit/.test(document.querySelector("[aria-label='Selections']")?.textContent ?? "")) window.note("leak"); }).observe(document.body, { subtree: true, childList: true, characterData: true }));
  await page.getByRole("link", { name: "Sign in" }).first().click();
  await signInOnPage(page, accounts.arriving);
  await expect(page).not.toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Open cart" }).click();
  await expect(drawer(page)).toContainText(/empty/i);
  expect(seen).toBe("");
  expect((await answer(await page.request.get("/api/v1/wishlist/ids"))).productIds).toEqual([]);
});

test("a failed change keeps the cart and can be repeated", async ({ page }) => {
  await signIn(page, accounts.basket);
  await addToAccount(page, "palak-paneer", { size: palakForTwo });
  await page.goto("/cart");
  const meal = line(page, "Palak Paneer Kit");
  await expect(meal).toBeVisible();
  await page.route("**/api/v1/cart/items/*", (route) => route.abort());
  await meal.getByRole("button", { name: "Remove Palak Paneer Kit" }).click();
  const problem = page.getByRole("alert").filter({ hasText: "couldn't reach FOODBOX" });
  await expect(problem).toBeVisible();
  await expect(meal, "nothing disappears without an answer").toBeVisible();
  await page.unroute("**/api/v1/cart/items/*");
  await problem.getByRole("button", { name: "Try the change again" }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();

  await page.route("**/api/v1/cart", (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(page.getByText("Your cart is empty."), "a failed request is not an empty cart").toHaveCount(0);
});
