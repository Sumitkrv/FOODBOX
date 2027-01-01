import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { accounts } from "./support/fixtures.js";
import { addToAccount, adminApi, answer, areaFor, dayFrom, person, send, signIn, signInOnPage, testAddress } from "./support/helpers.js";

/*
 * The order flows of Phase 9. Each test has its own customer, PIN code, and delivery area, so they
 * can run at the same time. All areas and addresses are made up.
 */
const status = (page, text) => expect(page.getByRole("status").filter({ hasText: text }).first()).toBeVisible();
const roti = { size: "KIT-PALAK-PANEER-2", addOns: [{ addOnId: "extra-roti", quantity: 1 }] };
const dayLabel = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${dayFrom(1)}T00:00:00Z`));
const press = (page, name) => page.getByRole("button", { name, exact: true }).click();
const read = async (page, path) => answer(await page.request.get(`/api/v1${path}`));
const orderList = (page) => read(page, "/orders");

/** Places a cash-on-delivery order through the API, as the person who is signed in on this page. */
async function orderFor(page, { pin, slot, slug = "palak-paneer", meal = roti }) {
  await addToAccount(page, slug, meal);
  const address = await answer(await send(page, "POST", "/users/me/addresses", testAddress({ postalCode: pin })));
  const { version } = await read(page, "/cart");
  const choice = { addressId: address.id, slotId: slot.id, version };
  const { fingerprint } = await answer(await send(page, "POST", "/checkout/quote", choice));
  const session = await answer(await send(page, "POST", "/checkout/sessions", { ...choice, fingerprint }, { "Idempotency-Key": randomUUID() }));
  return answer(await send(page, "POST", "/orders", { checkoutSessionId: session.id, paymentMethod: "cod", fingerprint: session.fingerprint }, { "Idempotency-Key": randomUUID() }));
}

/** From a full cart to the reserved checkout, with the address already saved. */
async function reserve(page) {
  await press(page, "Continue to delivery time");
  await page.getByRole("radio", { name: new RegExp(`^${dayLabel}`) }).check();
  await page.getByRole("radio", { name: /^6:00 pm to 9:00 pm/ }).check();
  await press(page, "Continue to review");
  await page.getByRole("button", { name: /^Reserve and continue · / }).click();
  await expect(page.getByRole("heading", { name: "Reserved for you" })).toBeVisible();
}

test("flows 1 and 2: a customised meal becomes a confirmed order and shows in the history", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await areaFor(await adminApi(browser), "420001");
  await page.goto("/login");
  await signInOnPage(page, accounts.orders1);
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto("/product/palak-paneer");
  const panel = page.getByRole("region", { name: "Your selection" });
  await panel.getByRole("radio", { name: /^2 servings/ }).check();
  await panel.getByRole("button", { name: "Add Extra Roti (4 pcs)" }).click();
  await panel.getByRole("button", { name: "Add to Box" }).click();
  await expect.poll(async () => (await read(page, "/cart")).items.length).toBe(1);

  await page.goto("/checkout");
  await press(page, "Add delivery address");
  for (const [name, value] of [[/Recipient name/, "Test Buyer"], [/Phone number/, "9000000000"], [/Flat, house, or building/, "Flat 1"], [/Street or area/, "Example Street"], [/PIN code/, "420001"], [/^City/, "Testville"], [/^State/, "Test State"]]) await page.getByRole("textbox", { name }).fill(value);
  await press(page, "Save address");
  await reserve(page);
  await page.getByRole("button", { name: "Place order · ₹586.00" }).click();

  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/orders\/FBX-[A-F0-9]{32}\/confirmation$/);
  const main = page.locator("main, [data-dark-mode-top]").first();
  const [order] = await orderList(page);
  for (const text of [order.orderNumber, "Palak Paneer Kit", "+ Extra Roti (4 pcs)", "₹586.00", "Cash on delivery · Pending collection", "Example Street"]) await expect(main).toContainText(text);
  await expect(main).not.toContainText(/Paid\b|rider|GPS|estimated arrival/i);
  // Reloading shows the same saved order, and places nothing.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  expect(await orderList(page)).toHaveLength(1);
  expect((await read(page, "/cart")).items).toEqual([]);

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Order History" }).click();
  const row = page.getByRole("list", { name: "Orders" }).getByRole("listitem").first();
  for (const text of [order.orderNumber, "Confirmed", "Palak Paneer Kit", "Pending collection", "₹586.00"]) await expect(row).toContainText(text);
  await page.getByRole("button", { name: "Delivered", exact: true }).click();
  await expect(page.getByText("You have no delivered orders.")).toBeVisible();
  await page.getByRole("button", { name: "Active", exact: true }).click();
  await page.getByRole("link", { name: "View details" }).click();
  await expect(page.getByRole("region", { name: "Order timeline" })).toContainText("Confirmed");
  await expect(page.locator("body")).toContainText("+ Extra Roti (4 pcs)");
});

test("flows 3 and 4: the admin prepares, issues, packs, and delivers, and the customer follows", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { slot } = await areaFor(await adminApi(browser), "420002");
  const buyer = await person(browser, accounts.orders2);
  const { orderNumber } = await orderFor(buyer, { pin: "420002", slot });

  await signIn(page, accounts.admin);
  await page.goto("/admin/orders");
  await page.getByLabel("Reference, email, phone, or name").fill(orderNumber);
  await press(page, "Search");
  await expect(page.getByRole("list", { name: "Orders" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("link", { name: orderNumber }).click();
  await expect(page.locator("main")).toContainText(accounts.orders2);
  await expect(page.getByRole("button", { name: "Record delivery" })).toHaveCount(0);

  const step = async (button, confirm, message, tick) => {
    await press(page, button);
    if (tick) await page.getByRole("form", { name: button }).getByRole("checkbox").check();
    if (confirm) await page.getByRole("form", { name: button }).getByRole("button", { name: confirm }).click();
    await status(page, message);
  };
  await step("Start preparation", null, "Order is now preparing.");
  await expect(page.getByRole("button", { name: "Confirm packing" }), "packing needs the ingredients to be issued").toHaveCount(0);
  await step("Issue ingredients", "Yes, issue ingredients", "Ingredients issued.");
  await expect(page.getByRole("button", { name: "Issue ingredients" })).toHaveCount(0);
  await step("Confirm packing", "Yes, confirm packing", "Order is now packed.", true);

  await buyer.goto(`/track?order=${orderNumber}`);
  const timeline = buyer.getByRole("region", { name: "Order timeline" });
  await expect(timeline.locator("[aria-current=step]")).toContainText("Packed");
  await expect(timeline).toContainText("Delivered");
  await expect(buyer.locator("main")).not.toContainText(/rider|GPS|estimated arrival|km away|Catalogue|Admin/i);

  await step("Record dispatch", "Yes, record dispatch", "Order is now out for delivery.", true);
  await step("Record delivery", "Yes, record delivery", "Order is now delivered.", true);
  await buyer.reload();
  await expect(timeline.locator("[aria-current=step]")).toContainText("Delivered");
  await expect(buyer.locator("main")).not.toContainText(/Paid|Cash received/);
  await buyer.goto(`/dashboard/orders/${orderNumber}`);
  await expect(buyer.locator("body")).toContainText("Pending collection");
  await expect(buyer.getByRole("button", { name: "Cancel order" })).toHaveCount(0);

  await step("Record cash collected", "Yes, record cash collected", "Cash collection recorded.", true);
  await buyer.reload();
  await expect(buyer.locator("body")).toContainText("Cash on delivery · Cash received");
});

test("flow 5: a customer cancels, and the place and the ingredients are free again", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "420003");
  await signIn(page, accounts.orders3);
  const { orderNumber } = await orderFor(page, { pin: "420003", slot });
  expect((await admin("GET", `/delivery-slots/${slot.id}`)).committed).toBe(1);

  await page.goto("/dashboard?tab=orders");
  await page.getByRole("button", { name: "Order History" }).click();
  await page.getByRole("link", { name: "Cancel order" }).click();
  await page.getByLabel(/^Cancellation reason/).fill("Plans changed");
  await press(page, "Confirm cancellation");
  await status(page, "Your order was cancelled.");
  await expect(page.locator("body")).toContainText("Cancelled by you. Reason: Plans changed");
  await expect(page.getByRole("button", { name: "Cancel order" })).toHaveCount(0);

  const saved = await admin("GET", `/orders/${orderNumber}`);
  expect([saved.status, saved.stockState, saved.ingredients.state]).toEqual(["cancelled", "released", "RELEASED"]);
  expect((await admin("GET", `/delivery-slots/${slot.id}`)).committed).toBe(0);
});

test("flow 6: a reorder is reviewed in the cart, and no order is placed", async ({ page, browser }) => {
  const { slot } = await areaFor(await adminApi(browser), "420004");
  await signIn(page, accounts.orders4);
  await orderFor(page, { pin: "420004", slot });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Order History" }).click();
  await press(page, "Reorder");
  await status(page, "1 meal kit added to your cart at today's prices.");
  await press(page, "View cart");
  await expect(page.getByRole("dialog").filter({ hasText: "Palak Paneer Kit" })).toBeVisible();
  expect((await read(page, "/cart")).items).toHaveLength(1);
  expect(await orderList(page)).toHaveLength(1);
});

test("flows 7 and 8: unknown references and other people's orders show nothing", async ({ page, browser }) => {
  const { slot } = await areaFor(await adminApi(browser), "420006");
  const owner = await person(browser, accounts.orders6);
  const { orderNumber } = await orderFor(owner, { pin: "420006", slot });
  await signIn(page, accounts.orders6b);

  for (const reference of [`FBX-${"0".repeat(32)}`, orderNumber]) {
    for (const path of [`/track?order=${reference}`, `/dashboard/orders/${reference}`, `/dashboard/orders/${reference}/confirmation`]) {
      await page.goto(path);
      await expect(page.getByText("This order was not found.")).toBeVisible();
      await expect(page.getByRole("region", { name: "Order timeline" })).toHaveCount(0);
      await expect(page.locator("body")).not.toContainText(/Example Street|Palak Paneer Kit/);
    }
  }
  for (const path of ["", "/timeline", "/receipt"]) expect((await page.request.get(`/api/v1/orders/${orderNumber}${path}`)).status()).toBe(404);
  expect((await send(page, "POST", `/orders/${orderNumber}/cancel`, { version: 0 })).status()).toBe(404);
  expect((await page.request.get(`/api/v1/admin/orders/${orderNumber}`)).status()).toBe(403);
  expect(await orderList(page)).toEqual([]);
});

test("flow 9: a new price leaves the amounts of an earlier order as they were", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "420007");
  await signIn(page, accounts.orders7);
  const meal = await read(page, "/products/test-order-price");
  const { orderNumber } = await orderFor(page, { pin: "420007", slot, slug: "test-order-price", meal: {} });
  await page.goto(`/dashboard/orders/${orderNumber}`);
  await expect(page.locator("body")).toContainText("₹547.00");

  const product = await admin("GET", `/products/${meal.id}`);
  await admin("PATCH", `/products/${meal.id}`, { version: product.version, variants: product.variants.map(({ availability, ...variant }) => ({ ...variant, priceMinor: 59900 })) });
  expect((await read(page, "/products/test-order-price")).variants[0].priceMinor).toBe(59900);
  await page.reload();
  await expect(page.locator("body")).toContainText("₹547.00");
  await expect(page.locator("body")).not.toContainText("₹648.00");
  expect((await admin("GET", `/orders/${orderNumber}`)).pricing.totalMinor).toBe(54700);
  await press(page, "Reorder available items");
  await expect(page.getByRole("status").filter({ hasText: "the price per kit was ₹498.00 and is ₹599.00 now." })).toBeVisible();
});

test("flow 10: pressing Place order again after a lost reply gives one order", async ({ page, browser }) => {
  await areaFor(await adminApi(browser), "420008");
  await signIn(page, accounts.orders8);
  await addToAccount(page, "palak-paneer", roti);
  await answer(await send(page, "POST", "/users/me/addresses", testAddress({ postalCode: "420008" })));
  await page.goto("/checkout");
  await reserve(page);

  const keys = [];
  await page.route("**/api/v1/orders", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length > 1) return route.continue();
    await route.fetch();
    return route.abort();
  });
  const place = page.getByRole("button", { name: "Place order · ₹586.00" });
  await place.click();
  await expect(page.getByRole("alert")).toContainText("We couldn't reach FOODBOX.");
  await place.dblclick();
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  expect(keys.length).toBe(2);
  expect(keys[1]).toBe(keys[0]);
  expect(await orderList(page)).toHaveLength(1);
});

test("order pages fit a phone, a tablet, and a desktop, for customers and staff", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const { slot } = await areaFor(await adminApi(browser), "420005");
  const buyer = await person(browser, accounts.orders5);
  const { orderNumber } = await orderFor(buyer, { pin: "420005", slot });
  await signIn(page, accounts.admin);
  const views = [
    [buyer, "/dashboard?tab=orders", orderNumber], [buyer, `/dashboard/orders/${orderNumber}/confirmation`, "Order confirmed"],
    [buyer, `/dashboard/orders/${orderNumber}`, orderNumber], [buyer, `/track?order=${orderNumber}`, orderNumber],
    [page, "/admin/orders", orderNumber], [page, `/admin/orders/${orderNumber}`, "Ingredients and batches"],
  ];
  for (const [width, height] of [[390, 844], [768, 1024], [1366, 850]]) {
    for (const [viewer, path, text] of views) {
      await viewer.setViewportSize({ width, height });
      await viewer.goto(path);
      if (path.endsWith("tab=orders")) await viewer.getByRole("button", { name: "Order History" }).click();
      await expect(viewer.getByText(text).first()).toBeVisible();
      expect(await viewer.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${path} at ${width}`).toBeLessThanOrEqual(1);
    }
  }
});
