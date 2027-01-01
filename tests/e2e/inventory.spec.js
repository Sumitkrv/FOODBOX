import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { accounts, origin } from "./support/fixtures.js";
import { answer, dayFrom, send, signIn, testAddress } from "./support/helpers.js";

const status = (page, text) => expect(page.getByRole("status").filter({ hasText: text }).first()).toBeVisible();
const table = (page, name) => page.getByRole("region", { name, exact: true });
const stockRow = async (page, name) => {
  await page.goto(`/admin/inventory?q=${encodeURIComponent(name)}`);
  return table(page, "Ingredient stock").getByRole("row", { name: new RegExp(name) });
};

test("an administrator receives stock and sees it in the table", async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto("/admin");
  await page.getByRole("link", { name: "Inventory", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Inventory" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Totals" })).toContainText("Known stock value");
  await expect(await stockRow(page, "Test saffron")).toContainText("Out of stock");
  await page.getByRole("link", { name: "Add stock of Test saffron" }).click();

  // The first wrong field is named and gets the focus, and nothing is sent.
  let sent = 0;
  page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/inventory/batches")) sent += 1; });
  await page.getByRole("button", { name: "Receive stock" }).click();
  await expect(page.getByLabel(/^Quantity/)).toBeFocused();
  await expect(page.getByText("Enter the date from the package.")).toBeVisible();
  expect(sent).toBe(0);
  await page.getByLabel(/^Quantity/).fill("1.25");
  await expect(page.getByLabel(/^Unit/)).toHaveValue("kg");
  await page.getByLabel(/^Cost of the whole delivery/).fill("499.50");
  await page.getByLabel(/^Expires on/).fill(dayFrom(30));

  // While the API works nothing claims success, and a second click does nothing.
  let release;
  const released = new Promise((done) => { release = done; });
  await page.route("**/admin/inventory/batches", async (route) => { await released; await route.continue(); }, { times: 1 });
  await page.getByRole("button", { name: "Receive stock" }).click();
  await expect(page.getByRole("button", { name: "Saving…" })).toBeDisabled();
  await expect(page.getByText(/received as batch/)).toHaveCount(0);
  release();
  await status(page, "1.25 kg of Test saffron received as batch FB-");
  expect(sent).toBe(1);
  await expect(await stockRow(page, "Test saffron")).toContainText("1.25 kg");
  await expect(await stockRow(page, "Test saffron")).toContainText("Enough");
  await page.getByRole("link", { name: "View batches of Test saffron" }).click();
  await expect(table(page, "Batches").getByRole("row")).toHaveCount(2);
});

test("a lost answer is repeated without counting the delivery twice", async ({ page }) => {
  await signIn(page, accounts.admin);
  const ingredient = await answer(await send(page, "POST", "/admin/ingredients", { slug: "test-retry", name: "Test retry spice", baseUnit: "g" }));
  await page.goto(`/admin/inventory/receive?ingredient=${ingredient.id}`);
  await page.getByLabel(/^Quantity/).fill("400");
  await page.getByLabel(/^Expires on/).fill(dayFrom(10));
  // The API saves the delivery, but its answer never arrives.
  await page.route("**/admin/inventory/batches", async (route) => { await route.fetch(); await route.abort(); }, { times: 1 });
  await page.getByRole("button", { name: "Receive stock" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "couldn't reach FOODBOX" })).toBeVisible();
  await expect(page.getByLabel(/^Quantity/)).toHaveValue("400");
  await page.getByRole("button", { name: "Receive stock" }).click();
  await status(page, "400 g of Test retry spice received");
  const [stored, ...others] = await answer(await page.request.get(`/api/v1/admin/inventory/batches?ingredient=${ingredient.id}`));
  expect([stored.onHand, others.length]).toEqual([400, 0]);
});

test("a supplier is created, delivers a batch, and keeps the history", async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto("/admin/suppliers");
  await page.getByRole("link", { name: "New supplier" }).click();
  await page.getByLabel(/^Name/).fill("Test Garden");
  await page.getByLabel("Email").fill("not an address");
  await page.getByRole("button", { name: "Create supplier" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await page.getByLabel("Email").fill("garden@example.test");
  await page.getByLabel("Add an ingredient").fill("test flour");
  await page.getByRole("button", { name: /^\+ Test flour/ }).click();
  await page.getByRole("button", { name: "Create supplier" }).click();
  await status(page, "Created.");
  await expect(page.getByText("Nothing was received from this supplier yet.")).toBeVisible();
  const address = page.url();

  await page.goto("/admin/inventory/receive");
  await page.getByLabel("Ingredient *").fill("test flour");
  await page.getByRole("button", { name: /^\+ Test flour/ }).click();
  await page.getByLabel("Supplier", { exact: true }).fill("garden");
  await page.getByRole("button", { name: /^\+ Test Garden/ }).click();
  await page.getByLabel(/^Quantity/).fill("3000");
  await page.getByLabel(/^Expires on/).fill(dayFrom(60));
  await page.getByLabel("Lot number of the supplier").fill("GARDEN-7");
  await page.getByRole("button", { name: "Receive stock" }).click();
  await status(page, "3 kg of Test flour received");
  await page.goto(address);
  await expect(table(page, "Deliveries").getByRole("row", { name: /GARDEN-7/ })).toContainText("3 kg");
  await page.getByRole("button", { name: "Archive" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await status(page, "Archived.");
  await expect(table(page, "Deliveries")).toContainText("GARDEN-7");
});

test("a correction changes the balance and stays in the history", async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto("/admin/inventory/batches?q=WALNUT-1");
  await page.getByRole("link", { name: "Open batch WALNUT-1" }).click();
  const form = table(page, "Correct the stock");
  await form.getByRole("button", { name: "Save correction" }).click();
  await expect(form).toContainText("Say in a few words what happened.");
  await form.getByLabel(/^Counted quantity/).fill("0.95");
  await form.getByLabel(/^Unit/).selectOption("kg");
  await form.getByLabel(/^Reason/).fill("Weighed again");
  await form.getByRole("button", { name: "Save correction" }).click();
  await status(page, "Saved. 950 g on hand now.");
  await form.getByLabel(/^What happened/).selectOption("WASTE");
  await form.getByLabel(/^Quantity/).fill("150");
  await form.getByLabel(/^Why it was thrown away/).selectOption("SPOILAGE");
  await form.getByLabel(/^Reason/).fill("Smelled bad");
  await form.getByRole("button", { name: "Save correction" }).click();
  await status(page, "Saved. 800 g on hand now.");
  await expect(table(page, "Latest movements")).toContainText("Counted by hand: Weighed again");
  await page.goto("/admin/inventory/movements?type=WASTE");
  await expect(table(page, "Movements").getByRole("row", { name: /WALNUT-1/ })).toContainText("cost ₹30.00");
  await expect(table(page, "Movements").getByRole("row", { name: /WALNUT-1/ })).toContainText("950 g → 800 g");
});

test("quarantine stops sales and packing until the order gets other stock", async ({ page, browser }) => {
  test.setTimeout(120_000);
  // A customer orders one box from the only batch.
  const buyer = await (await browser.newContext({ baseURL: origin })).newPage();
  await signIn(buyer, accounts.stock);
  const { variants: [size] } = await answer(await buyer.request.get("/api/v1/products/test-quarantine"));
  const { id: productId } = await answer(await buyer.request.get("/api/v1/products/test-quarantine"));
  const cart = await answer(await send(buyer, "POST", "/cart/items", { productId, variantId: size.id, quantity: 1, addOns: [] }, { "Idempotency-Key": randomUUID() }));
  const address = await answer(await send(buyer, "POST", "/users/me/addresses", testAddress()));
  const { slots: [slot] } = await answer(await buyer.request.get(`/api/v1/delivery/slots?pincode=400001&date=${dayFrom(2)}`));
  const choice = { addressId: address.id, slotId: slot.id, version: cart.version };
  const { fingerprint } = await answer(await send(buyer, "POST", "/checkout/quote", choice));
  const session = await answer(await send(buyer, "POST", "/checkout/sessions", { ...choice, fingerprint }, { "Idempotency-Key": randomUUID() }));
  const { orderNumber } = await answer(await send(buyer, "POST", "/orders", { checkoutSessionId: session.id, paymentMethod: "cod", fingerprint: session.fingerprint }, { "Idempotency-Key": randomUUID() }));

  await signIn(page, accounts.admin);
  await page.goto("/admin/inventory/batches?q=BERRY-FIRST");
  await page.getByRole("link", { name: "Open batch BERRY-FIRST" }).click();
  await page.getByRole("button", { name: "Put in quarantine" }).click();
  const dialog = page.getByRole("dialog", { name: "Put this batch in quarantine?" });
  await expect(dialog, "the affected order is named before anything happens").toContainText(orderNumber);
  await dialog.getByRole("button", { name: "Put in quarantine" }).click();
  await expect(dialog).toContainText("Say why.");
  await dialog.getByLabel(/^Reason/).fill("Damaged seal");
  await dialog.getByRole("button", { name: "Put in quarantine" }).click();
  await status(page, "The batch is in quarantine.");

  await buyer.goto("/product/test-quarantine");
  await expect(buyer.getByRole("region", { name: "Your selection" })).toContainText("Currently unavailable");
  await expect(buyer.getByRole("button", { name: "Unavailable", exact: true }).first()).toBeDisabled();

  // The order is stopped, it cannot simply go on, and the message leads to the decision.
  await page.goto(`/admin/orders/${orderNumber}`);
  await expect(page.getByRole("alert")).toContainText("BERRY-FIRST is in quarantine");
  await expect(page.getByRole("button", { name: "Start preparation" })).toHaveCount(0);
  const resume = async () => {
    await page.getByRole("button", { name: "Resume order", exact: true }).click();
    const form = page.getByRole("form", { name: "Resume order" });
    await form.getByLabel(/^Why can the order continue/).fill("Checked the stock");
    await form.getByRole("button", { name: "Yes, resume order" }).click();
  };
  await resume();
  await page.getByRole("link", { name: "Open the reservations that need a decision" }).click();
  await page.getByRole("link", { name: `Open the reservation of ${orderNumber}` }).click();
  await page.getByRole("button", { name: "Use other stock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Use other stock" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "There is not enough other stock." })).toBeVisible();

  const [berry] = await answer(await page.request.get("/api/v1/admin/ingredients?q=test%20berry"));
  await answer(await send(page, "POST", "/admin/inventory/batches", { ingredientId: berry.id, quantity: 1, unit: "kg", expiresOn: dayFrom(15), reference: "BERRY-SECOND" }, { "Idempotency-Key": randomUUID() }));
  await page.getByRole("button", { name: "Use other stock" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Use other stock" }).click();
  await status(page, "The order has other stock now.");
  await expect(table(page, "Batches of this reservation")).toContainText("BERRY-SECOND");
  await page.goto(`/admin/orders/${orderNumber}`);
  await resume();
  await status(page, "Order is now confirmed.");
  await page.getByRole("button", { name: "Start preparation" }).click();
  await status(page, "Order is now preparing.");
  await page.getByRole("button", { name: "Issue ingredients", exact: true }).click();
  await page.getByRole("button", { name: "Yes, issue ingredients" }).click();
  await status(page, "Ingredients issued.");
  await page.getByRole("button", { name: "Confirm packing", exact: true }).click();
  await page.getByRole("checkbox", { name: /^I packed this box/ }).check();
  await page.getByRole("button", { name: "Yes, confirm packing" }).click();
  await status(page, "Order is now packed.");
  await page.goto("/admin/inventory/batches?q=BERRY-SECOND");
  await expect(table(page, "Batches").getByRole("row", { name: /BERRY-SECOND/ })).toContainText("900 g");
  // For a recall, the batch also leads to the orders that used it.
  await page.getByRole("link", { name: "Open batch BERRY-SECOND" }).click();
  await page.getByRole("link", { name: "1 order used this batch" }).click();
  await expect(table(page, "Reservations").getByRole("row")).toHaveCount(2);
  await expect(table(page, "Reservations")).toContainText(orderNumber);
  await buyer.reload();
  await expect(buyer.getByRole("button", { name: "Add to Box" }).first()).toBeEnabled();
});

test("a product shows what the stock really allows for each size and extra", async ({ page }) => {
  await page.goto("/product/test-stock");
  const panel = page.getByRole("region", { name: "Your selection" }), notice = page.getByTestId("availability");
  const addToBox = panel.getByRole("button", { name: "Add to Box" });
  await expect(panel.getByRole("radio", { name: /For 8/ }).locator("..")).toContainText("Currently unavailable");
  await panel.getByRole("radio", { name: /For 2/ }).check();
  await expect(panel.getByText(/Price checked at/)).toBeVisible();
  await expect(notice).toHaveCount(0);
  await panel.getByRole("button", { name: "Add Herb bunch" }).click();
  await panel.getByRole("button", { name: "More: Herb bunch per kit" }).click();
  await expect(notice).toHaveText("The chosen extras cannot be added right now. Remove or change them.");
  await expect(panel.getByRole("button", { name: "Change your selection" })).toBeDisabled();
  await panel.getByRole("button", { name: "Fewer: Herb bunch per kit" }).click();
  await expect(notice).toHaveCount(0);
  await expect(addToBox).toBeEnabled();
  await panel.getByRole("button", { name: "More: Number of kits" }).click();
  await expect(notice).toHaveText("This many kits cannot be prepared right now. Choose fewer. Up to 1 kit is possible now.");
  await panel.getByRole("button", { name: "Fewer: Number of kits" }).click();
  await panel.getByRole("button", { name: "Fewer: Herb bunch per kit" }).click();
  // Nobody entered what is in the dip. That is not the same as sold out.
  await panel.getByRole("button", { name: "Add Unlisted dip" }).click();
  await expect(notice).toHaveText("We cannot confirm the stock of this selection right now.");
  await panel.getByRole("button", { name: "Fewer: Unlisted dip per kit" }).click();
  await panel.getByRole("radio", { name: /For 4/ }).check();
  await expect(addToBox).toBeEnabled();
  await addToBox.click();
  await expect(page.getByRole("dialog", { name: "Shopping cart" })).toContainText("Test Stock Thali");

  // The menu asks once for all cards, and says which meals cannot be ordered.
  const requests = [];
  page.on("request", (request) => { if (request.url().includes("/api/v1/products")) requests.push(request.url()); });
  await page.goto("/meal-kits?q=test%20empty");
  await expect(page.getByRole("article").filter({ hasText: "Test Empty Thali" })).toContainText("Currently unavailable");
  expect(requests.filter((url) => !url.includes("/products?"))).toEqual([]);
  await page.goto("/meal-kits?q=test%20empty&available=true");
  await expect(page.getByRole("article").filter({ hasText: "Test Empty Thali" })).toHaveCount(0);
});

test("customers cannot reach the inventory, its data, or its changes", async ({ page }) => {
  await signIn(page, accounts.visitor);
  for (const path of ["/admin/inventory", "/admin/inventory/batches", "/admin/suppliers"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
  }
  for (const path of ["summary", "ingredients", "batches", "movements", "reservations", "alerts", "check"]) expect((await page.request.get(`/api/v1/admin/inventory/${path}`)).status(), path).toBe(403);
  expect((await page.request.get("/api/v1/admin/suppliers")).status()).toBe(403);
  expect((await send(page, "POST", "/admin/inventory/batches", { ingredientId: "a".repeat(24), quantity: 1, unit: "g" }, { "Idempotency-Key": randomUUID() })).status()).toBe(403);
});

test("alerts for low stock and early expiry lead to the batch", async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.goto("/admin/inventory/alerts?type=NEAR_EXPIRY");
  const item = page.getByRole("listitem").filter({ hasText: "Test cream" });
  await expect(item).toContainText("300 g in batch CREAM-SOON");
  await item.getByRole("button", { name: "Mark the alert for Test cream as seen" }).click();
  await expect(item).toContainText("seen by admin");
  await item.getByRole("link", { name: "Open the batch of Test cream" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Test cream" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Batch CREAM-SOON");
  await page.goto("/admin/inventory/alerts?type=LOW_STOCK");
  await expect(page.getByRole("listitem").filter({ hasText: "Test cream" })).toContainText("300 g can be promised. The limit is 500 g.");
  await page.goto("/admin/inventory/batches?expiry=soon");
  await expect(table(page, "Batches").getByRole("row", { name: /CREAM-SOON/ })).toContainText("Expires soon");
  await page.goto("/admin/inventory");
  await page.getByRole("button", { name: "Run the stock check" }).click();
  await status(page, /^All \d+ batches match \d+ movements/);
});
