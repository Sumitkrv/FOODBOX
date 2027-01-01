import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { accounts } from "./support/fixtures.js";
import { addToAccount, addToCart, adminApi, answer, areaFor, dayFrom, person, runOut, send, signIn, signInOnPage, testAddress } from "./support/helpers.js";

/*
 * The 12 checkout flows of Phase 8. Each test has its own customer, PIN code, and delivery area, so
 * they can run at the same time. All areas and addresses are made up.
 */
const summary = (page) => page.getByRole("complementary", { name: "Order summary" });
const amount = (page, label) => summary(page).getByText(label, { exact: true }).locator("..").locator("dd");
const heading = (page, name) => page.getByRole("heading", { name, level: 2 });
const radio = (page, name) => page.getByRole("radio", { name });
const press = (page, name) => page.getByRole("button", { name }).click();
const roti = { size: "KIT-PALAK-PANEER-2", addOns: [{ addOnId: "extra-roti", quantity: 1 }] };
const comeBack = (page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

/** A signed-in customer with one kit and one address, on the checkout page. */
async function shopper(page, account, pin, { slug = "palak-paneer", meal = roti } = {}) {
  await signIn(page, accounts[account]);
  await addToAccount(page, slug, meal);
  await answer(await send(page, "POST", "/users/me/addresses", testAddress({ postalCode: pin })));
  await page.goto("/checkout");
  await expect(heading(page, "Where should we deliver?")).toBeVisible();
}
async function toReview(page, time = /^6:00 pm to 9:00 pm/) {
  await press(page, "Continue to delivery time");
  await radio(page, new RegExp(`^${dayLabel(1)}`)).check();
  await radio(page, time).check();
  await press(page, "Continue to review");
  await expect(heading(page, "Review your box")).toBeVisible();
}
async function reserve(page) {
  await page.getByRole("button", { name: /^Reserve and continue · / }).click();
  await expect(heading(page, "Reserved for you")).toBeVisible();
  await expect(page).toHaveURL(/\/checkout\?session=[a-f0-9]{24}$/);
  return new URL(page.url()).searchParams.get("session");
}
const dayLabel = (days) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${dayFrom(days)}T00:00:00Z`));
const slotOf = async (admin, id) => admin("GET", `/delivery-slots/${id}`);

test("flow 1: a guest signs in at the checkout, and the cart comes along to the right page", async ({ page, browser }) => {
  await areaFor(await adminApi(browser), "410001");
  await page.goto("/meal-kits");
  await addToCart(page, "palak-paneer", roti);
  await page.goto("/cart");
  await page.getByRole("link", { name: "Proceed to Checkout" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signInOnPage(page, accounts.checkout1);
  await expect(page).toHaveURL(/\/checkout$/);
  await expect(summary(page)).toContainText("Palak Paneer Kit");
  await expect(amount(page, "Subtotal")).toHaveText("₹537.00");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("foodbox-cart"))?.items ?? [])).toEqual([]);
});

test("flow 2: a customer adds an address, and its PIN code is checked", async ({ page, browser }) => {
  await areaFor(await adminApi(browser), "410002");
  await signIn(page, accounts.checkout2);
  await addToAccount(page, "palak-paneer", roti);
  await page.goto("/checkout");
  await press(page, "Add delivery address");
  await press(page, "Save address");
  await expect(page.getByLabel(/Recipient name/)).toBeFocused();
  await expect(page.getByText("Enter the flat, house, or building.")).toBeVisible();
  for (const [name, value] of [[/Recipient name/, "Zoë O'Neil"], [/Phone number/, "98765 43210"], [/Flat, house, or building/, "12/A, Test House"], [/Street or area/, "4th Cross #7"], [/Landmark/, "Near the park"], [/PIN code/, "410002"], [/^City/, "Testville"], [/^State/, "Test State"]]) await page.getByRole("textbox", { name }).fill(value);
  await radio(page, "Work").check();
  await press(page, "Save address");
  await expect(radio(page, /Work.*12\/A, Test House/)).toBeChecked();
  await expect(page.getByText("410002: We deliver to this PIN code.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to delivery time" })).toBeEnabled();
  // The same address is in the account, with its phone number in one form.
  await page.goto("/dashboard?tab=addresses");
  const entry = page.getByRole("listitem").filter({ hasText: "12/A, Test House" });
  await expect(entry).toContainText("+919876543210");
  await expect(entry).toContainText("Default");
  const kept = await page.evaluate(() => JSON.stringify(localStorage));
  expect(kept).not.toMatch(/Test House|98765|O'Neil/);
});

test("flow 3: an unsupported PIN code stops the checkout and keeps cart and address", async ({ page, browser }) => {
  await areaFor(await adminApi(browser), "410003");
  await shopper(page, "checkout3", "990003");
  await expect(page.getByText("990003: We do not deliver to this PIN code yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue to delivery time" })).toBeDisabled();
  await expect(summary(page)).toContainText("Palak Paneer Kit");
  // Another address solves it.
  await press(page, "Add delivery address");
  for (const [name, value] of [[/Recipient name/, "Test Buyer"], [/Phone number/, "9000000000"], [/Flat, house, or building/, "Flat 2"], [/Street or area/, "Other Street"], [/PIN code/, "410003"], [/^City/, "Testville"], [/^State/, "Test State"]]) await page.getByRole("textbox", { name }).fill(value);
  await press(page, "Save address");
  await expect(page.getByRole("button", { name: "Continue to delivery time" })).toBeEnabled();
  // The check in the header answers without an account, and keeps only the PIN code.
  await page.getByRole("button", { name: "Check delivery to your PIN code" }).click();
  const dialog = page.getByRole("dialog", { name: "Delivery check" });
  await dialog.getByLabel("PIN code").fill("12");
  await dialog.getByRole("button", { name: "Check", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Enter a six-digit PIN code.");
  await dialog.getByLabel("PIN code").fill("990003");
  await dialog.getByRole("button", { name: "Check", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("We do not deliver to this PIN code yet.");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Delivery PIN code 990003. Change it" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("foodbox-delivery-pin"))).toBe("990003");
});

test("flow 4: day and time lead to a quote with the final total, and nothing is reserved", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410004", { windows: [{ startTime: "18:00", endTime: "21:00" }, { startTime: "07:00", endTime: "09:00", capacity: 0 }] });
  await shopper(page, "checkout4", "410004");
  await press(page, "Continue to delivery time");
  // Nothing is chosen for the customer, and what cannot be booked says why.
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Continue to review" })).toBeDisabled();
  await expect(radio(page, new RegExp(`^${dayLabel(2)}.*No windows`))).toBeDisabled();
  await radio(page, new RegExp(`^${dayLabel(1)}.*Available`)).check();
  await expect(radio(page, /^7:00 am to 9:00 am.*Full/)).toBeDisabled();
  await radio(page, /^6:00 pm to 9:00 pm.*Book until/).check();
  await press(page, "Continue to review");
  for (const [label, value] of [["Subtotal", "₹537.00"], ["Discount", "₹0.00"], ["Delivery", "₹49.00"], ["Tax", "Included in the prices"], ["Total", "₹586.00"]]) await expect(amount(page, label), label).toHaveText(value);
  await expect(page.getByRole("button", { name: "Reserve and continue · ₹586.00" })).toBeEnabled();
  const { held, committed } = await slotOf(admin, slot.id);
  expect([held, committed]).toEqual([0, 0]);
  await press(page, "Change the time");
  await expect(radio(page, /^6:00 pm to 9:00 pm/)).toBeChecked();
});

test("flow 5: a coupon counts, and the reservation has the known total of ₹532.30", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410005"), day = 86_400_000;
  const coupon = await admin("POST", "/coupons", { code: "E2ECHECKOUT", discountType: "percentage", discountBasisPoints: 1000, minimumSubtotalMinor: 0, startsAt: new Date(Date.now() - day), expiresAt: new Date(Date.now() + day), state: "active" });
  await shopper(page, "checkout5", "410005");
  await toReview(page);
  await summary(page).getByLabel("Coupon code").fill("e2echeckout");
  await summary(page).getByRole("button", { name: "Apply" }).click();
  for (const [label, value] of [["Subtotal", "₹537.00"], ["Discount", "−₹53.70"], ["Delivery", "₹49.00"], ["Total", "₹532.30"]]) await expect(amount(page, label), label).toHaveText(value);
  await reserve(page);
  await expect(page.getByText("Your ingredients, your delivery place, and your coupon are kept until")).toBeVisible();
  await expect(page.getByRole("timer", { name: "Time left" })).toHaveText(/^1[45]:\d\d$/);
  await expect(amount(page, "Total")).toHaveText("₹532.30");
  // No payment that does not exist, and no order.
  await expect(page.locator("main")).toContainText("Online payment is not available yet, and nothing is charged now.");
  await expect(page.locator("main")).not.toContainText(/UPI|card number|razorpay|order confirmed/i);
  await expect(page.locator("main").getByRole("textbox")).toHaveCount(0);
  expect((await slotOf(admin, slot.id)).held).toBe(1);
  expect((await admin("GET", `/coupons/${coupon.id}`)).usage).toMatchObject({ held: 1, used: 0 });
  expect(await answer(await page.request.get("/api/v1/orders"))).toEqual([]);
});

test("flow 6: a meal that somebody else took stops the reservation, and nothing is held", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410006");
  await shopper(page, "checkout6", "410006", { slug: "test-scarce", meal: {} });
  await toReview(page);
  await expect(page.getByRole("button", { name: /^Reserve and continue · / })).toBeEnabled();
  // The other customer reserves the only box in the meantime.
  const other = await person(browser, accounts.checkout6b);
  await addToAccount(other, "test-scarce");
  const address = await answer(await send(other, "POST", "/users/me/addresses", testAddress({ postalCode: "410006" })));
  const choice = { addressId: address.id, slotId: slot.id, version: (await answer(await other.request.get("/api/v1/cart"))).version };
  const quote = await answer(await send(other, "POST", "/checkout/quote", choice));
  await answer(await send(other, "POST", "/checkout/sessions", { ...choice, fingerprint: quote.fingerprint }, { "Idempotency-Key": randomUUID() }));
  await page.getByRole("button", { name: /^Reserve and continue · / }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Test Scarce Meal —" })).toBeVisible();
  await page.getByRole("alert").getByRole("link", { name: "Open your cart" }).first().click();
  await expect(page.getByRole("list", { name: "Selections" })).toContainText("Not enough stock");
  expect((await slotOf(admin, slot.id)).held).toBe(1);
});

test("flow 7: a window that fills up asks for another one and keeps everything else", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410007", { windows: [{ startTime: "18:00", endTime: "21:00", capacity: 1 }, { startTime: "10:00", endTime: "12:00" }] });
  await shopper(page, "checkout7", "410007");
  await toReview(page);
  await admin("PATCH", `/delivery-slots/${slot.id}`, { capacity: 0, version: slot.version });
  await page.getByRole("button", { name: /^Reserve and continue · / }).click();
  await expect(page.getByRole("alert")).toContainText("This delivery window is full.");
  await press(page, "Choose another time");
  await expect(radio(page, new RegExp(`^${dayLabel(1)}`)), "The day stays.").toBeChecked();
  await expect(radio(page, /^6:00 pm to 9:00 pm.*Full/)).toBeDisabled();
  await radio(page, /^10:00 am to 12:00 pm/).check();
  await press(page, "Continue to review");
  await reserve(page);
  await expect(page.locator("main")).toContainText("10:00 am to 12:00 pm");
});

test("flow 8: a refresh and another tab show the same reservation, without more time", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410008");
  await shopper(page, "checkout8", "410008");
  await toReview(page);
  const id = await reserve(page), read = async () => (await answer(await page.request.get(`/api/v1/checkout/sessions/${id}`))).expiresAt;
  const until = await read();
  await page.reload();
  await expect(heading(page, "Reserved for you")).toBeVisible();
  // Without the address of the session, for example from a bookmark, it is found as well.
  const tab = await page.context().newPage();
  await tab.goto("/checkout");
  await expect(heading(tab, "Reserved for you")).toBeVisible();
  await expect(tab).toHaveURL(new RegExp(`session=${id}$`));
  expect(await read()).toBe(until);
  expect((await slotOf(admin, slot.id)).held).toBe(1);
  // The cart says what is going on, and a change there ends the reservation.
  await page.goto("/cart");
  await expect(page.getByText("You have a checkout in progress.")).toBeVisible();
  await page.getByRole("button", { name: /^Remove Palak/ }).click();
  await expect(page.getByText("You have a checkout in progress.")).toHaveCount(0);
  await comeBack(tab);
  await expect(heading(tab, "Your reservation ended")).toBeVisible();
  expect((await slotOf(admin, slot.id)).held).toBe(0);
});

test("flow 9: cancelling gives everything back and keeps the cart", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410009");
  await shopper(page, "checkout9", "410009");
  await toReview(page);
  await reserve(page);
  await press(page, "Cancel checkout");
  await page.getByRole("dialog").getByRole("button", { name: "Keep it" }).click();
  await expect(heading(page, "Reserved for you")).toBeVisible();
  await press(page, "Cancel checkout");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel checkout" }).click();
  await expect(heading(page, "Checkout cancelled")).toBeInViewport();
  expect((await slotOf(admin, slot.id)).held).toBe(0);
  // Starting again needs no new choice of address and time.
  await press(page, "Review and try again");
  await expect(heading(page, "Review your box")).toBeVisible();
  await expect(amount(page, "Total")).toHaveText("₹586.00");
  await reserve(page);
  expect((await slotOf(admin, slot.id)).held).toBe(1);
});

test("flow 10: a reservation that ran out says so, holds nothing, and can start again", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410010");
  await shopper(page, "checkout10", "410010");
  await toReview(page);
  const id = await reserve(page);
  await runOut(id, 90_000);
  await comeBack(page);
  await expect(page.getByText("Less than two minutes left.")).toBeVisible();
  await expect(page.getByRole("timer")).toHaveText(/^1:\d\d$/);
  await runOut(id, 3000);
  await comeBack(page);
  // The page notices the end by itself and asks the API.
  await expect(heading(page, "Your reservation ran out")).toBeInViewport({ timeout: 15_000 });
  await expect(page.locator("main")).toContainText("nothing was charged");
  expect((await slotOf(admin, slot.id)).held).toBe(0);
  await page.reload();
  await expect(heading(page, "Your reservation ran out")).toBeVisible();
  await press(page, "Review and try again");
  await expect(heading(page, "Review your box")).toBeVisible();
});

test("flow 11: another customer cannot see or end a checkout or an address", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410011");
  await shopper(page, "checkout11", "410011");
  await toReview(page);
  const id = await reserve(page);
  const other = await person(browser, accounts.checkout11b);
  await other.goto(`/checkout?session=${id}`);
  await expect(other.getByRole("alert")).toContainText("This checkout was not found.");
  await expect(other.locator("body")).not.toContainText(/Test House|Palak/);
  await other.getByRole("button", { name: "Start a new checkout" }).click();
  await expect(other.getByText("Your cart is empty.")).toBeVisible();
  expect((await send(other, "POST", `/checkout/sessions/${id}/cancel`)).status()).toBe(404);
  const [address] = await answer(await page.request.get("/api/v1/users/me/addresses"));
  expect((await other.request.get(`/api/v1/users/me/addresses/${address.id}`)).status()).toBe(404);
  await other.goto("/dashboard?tab=addresses");
  await expect(other.getByText("You have no saved addresses yet.")).toBeVisible();
  expect((await slotOf(admin, slot.id)).held).toBe(1);
  // Staff have no checkout.
  const staff = await person(browser, accounts.admin);
  await staff.goto("/checkout");
  await expect(staff.getByRole("heading", { name: "Access restricted" })).toBeVisible();
});

test("flow 12: an administrator opens an area with slots, and a customer sees them", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const buyer = await person(browser, accounts.checkout12);
  await signIn(page, accounts.admin);
  await page.goto("/admin/delivery-zones?edit=new");
  await press(page, "Create delivery area");
  await expect(page.getByLabel(/^Name/)).toBeFocused();
  await page.getByLabel(/^Name/).fill("Browser test area 12");
  await page.getByLabel(/^PIN codes/).fill("410012, 410013");
  await page.getByLabel(/^City/).fill("Testville");
  await page.getByLabel(/^Delivery fee/).fill("35.50");
  await page.getByLabel(/^No delivery fee from/).fill("900");
  await page.getByLabel(/^Preparation time/).fill("60");
  await press(page, "Create delivery area");
  await expect(page.getByRole("heading", { level: 1, name: "Browser test area 12" })).toBeVisible();
  const check = async (text) => { await buyer.goto("/cart"); await buyer.goto("/product/palak-paneer"); const box = buyer.getByRole("region", { name: "Delivery to your PIN code" }); await box.getByLabel("PIN code").fill("410012"); await box.getByRole("button", { name: "Check", exact: true }).click(); await expect(box).toContainText(text); };
  await check("We do not deliver to this PIN code yet.");
  await press(page, "Activate");
  await expect(page.getByRole("status").filter({ hasText: "Activated." })).toBeVisible();
  await check("no delivery window is open right now");

  await page.getByRole("link", { name: "Show the slots of this area" }).click();
  await page.getByText("Create slots for many days", { exact: true }).first().click();
  const plan = page.getByRole("form", { name: "Create slots for many days" });
  await plan.getByLabel("Delivery area").fill("Browser test area 12");
  await plan.getByRole("button", { name: /^\+ Browser test area 12/ }).click();
  await plan.getByLabel(/^First date/).fill(dayFrom(1));
  await plan.getByLabel(/^Last date/).fill(dayFrom(3));
  await plan.getByLabel(/^Window 1 starts/).fill("18:00");
  await plan.getByLabel(/^Window 1 ends/).fill("21:00");
  await plan.getByLabel(/^Capacity/).fill("4");
  await plan.getByLabel(/^Bookings close/).fill("120");
  await press(plan, "Create slots");
  await expect(plan.getByRole("status")).toHaveText("3 slots created.");
  await press(plan, "Create slots");
  await expect(plan.getByRole("status")).toContainText("0 slots created. 3 slots existed already");
  await expect(page.getByRole("listitem").filter({ hasText: "4 of 4 free, 0 held, 0 taken" })).toHaveCount(3);
  await check("We deliver to this PIN code.");
  await expect(buyer.getByRole("region", { name: "Delivery to your PIN code" })).toContainText("The first open delivery day is");
  await expect(buyer.getByRole("region", { name: "Delivery to your PIN code" })).toContainText("Delivery fee ₹35.50, no fee from ₹900.00 of meal kits");

  // A customer reserves a place. The administrator sees it, and is asked before ending it.
  await addToAccount(buyer, "palak-paneer", roti);
  await answer(await send(buyer, "POST", "/users/me/addresses", testAddress({ postalCode: "410012" })));
  await buyer.goto("/checkout");
  await toReview(buyer);
  await expect(amount(buyer, "Total")).toHaveText("₹572.50");
  await reserve(buyer);
  await page.reload();
  await page.getByRole("link", { name: new RegExp(`^Edit ${dayLabel(1)}`) }).click();
  await expect(page.getByRole("region", { name: "Places" })).toContainText("Held for a checkout1");
  await press(page, "Deactivate");
  await expect(page.getByRole("alert")).toContainText("1 customer is checking out with this right now.");
  await press(page, "End these checkouts and save");
  await expect(page.getByRole("status").filter({ hasText: "Switched off." })).toBeVisible();
  await comeBack(buyer);
  await expect(heading(buyer, "Your reservation ended")).toBeVisible();
  await expect(buyer.locator("main")).toContainText("Your cart is saved.");
});

test("a new fee is shown and confirmed again before anything is reserved", async ({ page, browser }) => {
  const admin = await adminApi(browser), { zone, slot } = await areaFor(admin, "410014");
  await shopper(page, "checkout14", "410014");
  await toReview(page);
  await expect(page.getByRole("button", { name: "Reserve and continue · ₹586.00" })).toBeEnabled();
  await admin("PATCH", `/delivery-zones/${zone.id}`, { baseFeeMinor: 5900, version: zone.version });
  await press(page, "Reserve and continue · ₹586.00");
  await expect(page.getByRole("alert")).toContainText("Delivery: ₹49.00 is now ₹59.00");
  expect((await slotOf(admin, slot.id)).held).toBe(0);
  await press(page, "Reserve and continue · ₹596.00");
  await expect(heading(page, "Reserved for you")).toBeVisible();
});

test("a lost answer is repeated without reserving twice", async ({ page, browser }) => {
  const admin = await adminApi(browser), { slot } = await areaFor(admin, "410015");
  await shopper(page, "checkout15", "410015");
  await toReview(page);
  const keys = [];
  await page.route("**/api/v1/checkout/sessions", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length > 1) return route.continue();
    await route.fetch();
    return route.abort();
  });
  await page.getByRole("button", { name: /^Reserve and continue · / }).click();
  await expect(page.getByRole("alert")).toContainText("We couldn't reach FOODBOX.");
  await reserve(page);
  expect([keys.length, new Set(keys).size]).toEqual([2, 1]);
  expect((await slotOf(admin, slot.id)).held).toBe(1);
});

for (const [name, width, height, account, pin] of [["mobile", 390, 844, "checkout16", "410016"], ["tablet", 768, 1024, "checkout17", "410017"], ["desktop", 1366, 850, "checkout18", "410018"]]) {
  test(`every checkout step fits a ${name} screen and works with the keyboard`, async ({ page, browser }) => {
    await areaFor(await adminApi(browser), pin);
    await page.setViewportSize({ width, height });
    const fits = async (step) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), step).toBeLessThanOrEqual(1);
    await shopper(page, account, pin);
    await fits("address");
    await press(page, "Add delivery address");
    await fits("address form");
    await page.getByRole("button", { name: "Cancel" }).click();
    await press(page, "Continue to delivery time");
    await radio(page, new RegExp(`^${dayLabel(1)}`)).focus();
    await page.keyboard.press("Space");
    await expect(radio(page, /^6:00 pm to 9:00 pm/)).toBeVisible();
    await fits("time");
    await radio(page, /^6:00 pm to 9:00 pm/).focus();
    await page.keyboard.press("Space");
    await page.getByRole("button", { name: "Continue to review" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Reserve and continue · / })).toBeEnabled();
    await fits("review");
    await reserve(page);
    await fits("reserved");
    await press(page, "Place order · ₹586.00");
    await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
    await fits("order");
  });
}

test("the checkout is closed with an honest message when the API has no tax rule", async ({ page, browser }) => {
  await areaFor(await adminApi(browser), "410019");
  await shopper(page, "checkout19", "410019");
  await page.route("**/api/v1/checkout/quote", (route) => route.fulfill({ status: 503, json: { success: false, error: { code: "CHECKOUT_NOT_CONFIGURED", message: "Checkout is not open yet, because the shop has not set how taxes are charged. Your cart is saved." } } }));
  await toReview(page);
  await expect(page.getByRole("alert")).toContainText("Checkout is not open yet");
  await expect(page.getByRole("button", { name: "Reserve and continue", exact: true })).toBeDisabled();
});

test("addresses in the account can be edited, made the default, and removed", async ({ page }) => {
  await signIn(page, accounts.checkout20);
  for (const fields of [{ label: "HOME" }, { label: "OTHER", labelName: "Mum's place" }]) await answer(await send(page, "POST", "/users/me/addresses", testAddress(fields)));
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Saved Addresses" }).click();
  await expect(page).toHaveURL(/tab=addresses$/);
  await page.getByRole("button", { name: "Make Mum's place the default" }).click();
  await expect(page.getByRole("status")).toContainText("Default address updated.");
  await page.getByRole("button", { name: "Edit Home" }).click();
  await page.getByLabel(/Landmark/).fill("Blue gate");
  await press(page, "Save address");
  await expect(page.getByRole("listitem").filter({ hasText: "Blue gate" })).toBeVisible();
  await page.getByRole("button", { name: "Remove Mum's place" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove this address?" });
  await expect(dialog).toContainText("Your oldest other address becomes the default.");
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Blue gate" })).toContainText("Default");
  await expect(page.getByText("Mum's place")).toHaveCount(0);
});
