import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { accounts, gatewayPort, password, payOrigin } from "./support/fixtures.js";
import { answer, dayFrom, testAddress } from "./support/helpers.js";

/*
 * Online payment in the browser. Razorpay is replaced on both sides: its API by a stand-in in the test
 * server, and checkout.js by the small window below. So these tests show what FOODBOX does with a
 * payment, not that Razorpay works. All areas and addresses are made up.
 */
test.use({ baseURL: payOrigin });
test.setTimeout(120_000);

const control = async (action, data) => (await fetch(`http://127.0.0.1:${gatewayPort}/${action}`, { method: "POST", body: JSON.stringify(data) })).json();

const checkoutScript = `window.Razorpay = class {
  constructor(options) { this.options = options; this.listeners = {}; }
  on(name, listener) { this.listeners[name] = listener; }
  open() {
    const box = document.createElement("div");
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Stand-in payment window");
    box.style.cssText = "position:fixed;inset:0;z-index:9999;background:#fff;color:#000;padding:2rem;display:flex;gap:1rem;flex-wrap:wrap;align-content:center;justify-content:center";
    const button = (label, act) => {
      const element = document.createElement("button");
      element.textContent = label;
      element.style.cssText = "padding:1rem;border:1px solid #000";
      element.onclick = act;
      box.append(element);
    };
    const pay = (status) => window.__gateway("pay", { providerOrderId: this.options.order_id, status });
    const finish = async (status) => { const response = await pay(status); box.remove(); this.options.handler(response); };
    button("Pay (test)", () => finish("captured"));
    button("Approve without capture (test)", () => finish("authorized"));
    button("Decline (test)", async () => { await pay("failed"); this.listeners["payment.failed"]?.({ error: { description: "The bank declined this test payment." } }); });
    button("Close (test)", () => { box.remove(); this.options.modal.ondismiss(); });
    window.__opened = this.options;
    document.body.append(box);
  }
};`;

test.beforeEach(async ({ page }) => {
  await page.exposeFunction("__gateway", control);
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({ contentType: "application/javascript", body: checkoutScript }));
});

async function signIn(page, email) {
  const { data } = await (await page.request.get("/api/v1/auth/csrf")).json();
  const response = await page.request.post("/api/v1/auth/login", { headers: { Origin: payOrigin, "X-CSRF-Token": data.csrfToken }, data: { email, password } });
  expect(response.status(), await response.text()).toBe(200);
}
async function send(page, method, path, data, headers = {}) {
  const { data: { csrfToken } } = await (await page.request.get("/api/v1/auth/csrf")).json();
  return answer(await page.request.fetch(`/api/v1${path}`, { method, headers: { Origin: payOrigin, "X-CSRF-Token": csrfToken, ...headers }, data }));
}
async function staff(browser) {
  const page = await (await browser.newContext({ baseURL: payOrigin })).newPage();
  await signIn(page, accounts.admin);
  return page;
}

/** A signed-in customer with one kit, a held checkout for tomorrow, and nothing paid. */
async function heldCheckout(page, browser, account, pin) {
  const admin = await staff(browser);
  const zone = await send(admin, "POST", "/admin/delivery-zones", { name: `Payment test area ${pin}`, postalCodes: [pin], baseFeeMinor: 4900, leadTimeMinutes: 0, deliveryDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"], state: "active" });
  const slot = await send(admin, "POST", "/admin/delivery-slots", { zoneId: zone.id, date: dayFrom(1), startTime: "18:00", endTime: "21:00", cutoffMinutes: 60, capacity: 9 });
  await signIn(page, accounts[account]);
  const meal = await answer(await page.request.get("/api/v1/products/palak-paneer"));
  await send(page, "POST", "/cart/items", { productId: meal.id, variantId: "KIT-PALAK-PANEER-2", quantity: 1, addOns: [{ addOnId: "extra-roti", quantity: 1 }] }, { "Idempotency-Key": randomUUID() });
  const address = await send(page, "POST", "/users/me/addresses", testAddress({ postalCode: pin }));
  const cart = await answer(await page.request.get("/api/v1/cart"));
  const wanted = { addressId: address.id, slotId: slot.id, version: cart.version };
  const quote = await send(page, "POST", "/checkout/quote", wanted);
  const session = await send(page, "POST", "/checkout/sessions", { ...wanted, fingerprint: quote.fingerprint }, { "Idempotency-Key": randomUUID() });
  await page.goto(`/checkout?session=${session.id}`);
  await expect(page.getByRole("heading", { name: "Reserved for you" })).toBeVisible();
  return { admin, session };
}

const gatewayWindow = (page) => page.getByRole("dialog", { name: "Stand-in payment window" });
const inWindow = (page, name) => gatewayWindow(page).getByRole("button", { name }).click();
const pay = (page) => page.getByRole("button", { name: /^(Pay|Try payment again) · ₹586\.00$/ });
const panel = (page) => page.getByRole("region", { name: "Payment", exact: true });
const noSideScroll = async (page) => {
  for (const width of [390, 768, 1366]) {
    await page.setViewportSize({ width, height: 850 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `No sideways scrolling at ${width}px`).toBeLessThanOrEqual(0);
  }
};

test("payment 1: an online payment is verified, confirms the order, and gives a receipt", async ({ page, browser }) => {
  const loaded = [];
  page.on("request", (request) => { if (request.url().includes("razorpay.com")) loaded.push(request.url()); });
  await heldCheckout(page, browser, "pay1", "450001");
  await expect(page.getByRole("radio", { name: /Pay online/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /Cash on delivery/ })).toBeVisible();
  expect(loaded, "The payment script is loaded only when a payment starts.").toEqual([]);
  await noSideScroll(page);
  await pay(page).click();
  await expect(gatewayWindow(page)).toBeVisible();
  const opened = await page.evaluate(() => window.__opened);
  expect([opened.amount, opened.currency, opened.name]).toEqual([58_600, "INR", "FOODBOX"]);
  await inWindow(page, "Pay (test)");
  await expect(page).toHaveURL(/\/dashboard\/orders\/FBX-[A-F0-9]{32}\/confirmation$/);
  await expect(page.getByRole("heading", { level: 1, name: "Order confirmed" })).toBeVisible();
  await expect(panel(page)).toContainText("Payment received and verified.");
  await expect(panel(page)).toContainText("Paid online₹586.00");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download payment receipt (PDF)" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^FOODBOX-payment-receipt-FBX-[A-F0-9]{32}\.pdf$/);
  expect((await readFile(await download.path())).subarray(0, 5).toString()).toBe("%PDF-");
  expect((await answer(await page.request.get("/api/v1/cart"))).items).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/pay_Fake|order_Fake|Test House/);
  await noSideScroll(page);
});

test("payment 2: a closed window and a declined try leave the order open, and it can be paid later", async ({ page, browser }) => {
  await heldCheckout(page, browser, "pay2", "450002");
  await pay(page).click();
  await inWindow(page, "Close (test)");
  await expect(page.getByRole("alert").filter({ hasText: "You closed the payment window" })).toBeVisible();
  await expect(page.getByRole("radio", { name: /Cash on delivery/ })).toHaveCount(0);
  await pay(page).click();
  await inWindow(page, "Decline (test)");
  await inWindow(page, "Close (test)");
  await expect(page.getByRole("alert").filter({ hasText: "The bank declined this test payment." })).toBeVisible();
  await page.getByRole("link", { name: "Check the status of the order" }).click();
  await expect(panel(page)).toContainText("Payment is not complete yet.");
  await panel(page).getByRole("button", { name: "Pay ₹586.00 now" }).click();
  await inWindow(page, "Pay (test)");
  await expect(panel(page)).toContainText("Payment received and verified.");
  await expect(panel(page).getByRole("button", { name: /now$/ })).toHaveCount(0);
});

test("payment 3: a payment that is only approved stays pending until it is captured", async ({ page, browser }) => {
  await heldCheckout(page, browser, "pay3", "450003");
  await pay(page).click();
  let response;
  page.on("request", (request) => { if (request.url().endsWith("/payments/razorpay/verify")) response = request.postDataJSON(); });
  await inWindow(page, "Approve without capture (test)");
  await expect(page.getByRole("heading", { level: 1, name: "Payment not confirmed yet" })).toBeVisible();
  await expect(panel(page)).toContainText("Do not pay again.");
  await expect(panel(page).getByRole("button", { name: /now$/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Payment not confirmed yet" })).toBeVisible();
  expect((await control("capture", { paymentId: response.razorpayPaymentId })).status).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Order confirmed" })).toBeVisible({ timeout: 30_000 });
});

test("payment 4: cash on delivery is still a choice beside online payment", async ({ page, browser }) => {
  await heldCheckout(page, browser, "pay4", "450004");
  await page.getByRole("radio", { name: /Cash on delivery/ }).check();
  await page.getByRole("button", { name: "Place order · ₹586.00" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Order confirmed" })).toBeVisible();
  await expect(panel(page)).toContainText("Pay ₹586.00 in cash when your order arrives.");
  await expect(page.getByRole("button", { name: "Download order summary (PDF)" })).toBeVisible();
});

test("payment 5: an administrator refunds part of a payment, and both sides see it", async ({ page, browser }) => {
  const { admin } = await heldCheckout(page, browser, "pay5", "450005");
  let paymentId;
  page.on("request", (request) => { if (request.url().endsWith("/payments/razorpay/verify")) paymentId = request.postDataJSON().razorpayPaymentId; });
  await pay(page).click();
  await inWindow(page, "Pay (test)");
  await expect(page.getByRole("heading", { level: 1, name: "Order confirmed" })).toBeVisible();
  const orderNumber = page.url().match(/FBX-[A-F0-9]{32}/)[0];

  await admin.goto("/admin/payments");
  await expect(admin.getByRole("region", { name: "Payment totals" })).toContainText("Verified online");
  await admin.getByLabel("Order or gateway reference").fill(orderNumber);
  await admin.getByRole("button", { name: "Search" }).click();
  await expect(admin.getByRole("list", { name: "Payments" }).getByRole("listitem")).toHaveCount(1);
  await admin.getByRole("link", { name: orderNumber }).click();
  await expect(admin.getByRole("heading", { level: 1, name: orderNumber })).toBeVisible();
  await expect(admin.getByRole("button", { name: /mark.*paid/i })).toHaveCount(0);

  const refund = admin.getByRole("region", { name: "Refund", exact: true });
  await refund.getByLabel(/Amount/).fill("900");
  await refund.getByLabel(/Reason/).fill("One item was damaged");
  await refund.getByRole("button", { name: "Review the refund" }).click();
  await expect(refund.getByText("At most ₹586.00 can be refunded.")).toBeVisible();
  await refund.getByLabel(/Amount/).fill("100");
  await refund.getByRole("button", { name: "Review the refund" }).click();
  const confirm = admin.getByRole("dialog", { name: "Refund this amount?" });
  await expect(confirm).toContainText("₹100.00");
  await confirm.getByRole("button", { name: "Refund ₹100.00" }).click();
  await expect(refund.getByRole("status")).toContainText("It is not processed yet.");
  await expect(admin.getByRole("region", { name: "Refunds" })).toContainText("Processing");

  expect((await control("processRefunds", { paymentId })).processed).toBe(1);
  await admin.getByRole("button", { name: "Refresh" }).click();
  await expect(admin.getByRole("region", { name: "Refunds" })).toContainText("Processed");
  await noSideScroll(admin);
  await page.goto(`/dashboard/orders/${orderNumber}`);
  await expect(panel(page)).toContainText("₹100.00 of ₹586.00 was refunded.");
});

test("payment 6: without the payment script nothing is charged, and the customer is told", async ({ page, browser }) => {
  await page.unroute("https://checkout.razorpay.com/v1/checkout.js");
  await page.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.abort());
  await heldCheckout(page, browser, "pay6", "450006");
  await pay(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "The payment window could not be opened." })).toBeVisible();
  await expect(pay(page)).toBeEnabled();
});
