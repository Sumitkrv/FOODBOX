import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { MongoClient, ObjectId } from "../../../server/node_modules/mongodb/lib/index.js";
import { accounts, databaseName, mailFolder, origin, password } from "./fixtures.js";

export async function signIn(page, email) {
  const { data } = await (await page.request.get("/api/v1/auth/csrf")).json();
  const response = await page.request.post("/api/v1/auth/login", {
    headers: { Origin: origin, "X-CSRF-Token": data.csrfToken }, data: { email, password },
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** Sends a request as the person who is signed in on this page. */
export async function send(page, method, path, data, headers = {}) {
  const { data: { csrfToken } } = await (await page.request.get("/api/v1/auth/csrf")).json();
  return page.request.fetch(`/api/v1${path}`, { method, headers: { Origin: origin, "X-CSRF-Token": csrfToken, ...headers }, data });
}
export async function answer(reply) {
  const body = await reply.json();
  expect(reply.ok(), JSON.stringify(body)).toBe(true);
  return body.data;
}

/** Changes the catalogue through the real API as an administrator, while another page is open. */
export async function adminApi(browser) {
  const context = await browser.newContext({ baseURL: origin });
  const page = await context.newPage();
  await signIn(page, accounts.admin);
  return async (method, path, data) => answer(await send(page, method, `/admin${path}`, data));
}

export async function signInOnPage(page, email, secret = password) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(secret);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

// Reads the newest saved email for an address and returns the page its button opens.
export async function emailedLink(email, path) {
  let link;
  await expect.poll(async () => {
    const files = (await readdir(mailFolder).catch(() => [])).sort().reverse();
    for (const file of files) {
      const page = await readFile(`${mailFolder}/${file}`, "utf8");
      if (page.includes(`Preview for ${email} `)) link ??= page.match(new RegExp(`href="(${origin}${path}#token=[^"]+)"`))?.[1];
    }
    return link;
  }).toBeTruthy();
  return link.replace(origin, "");
}

export const adminPaths = ["", "/orders", "/products", "/products/new", "/categories", "/recipes", "/ingredients", "/add-ons", "/reviews", "/inventory", "/inventory/receive", "/inventory/batches", "/inventory/movements", "/inventory/reservations", "/inventory/alerts", "/suppliers", "/suppliers?edit=new", "/delivery-zones", "/delivery-zones?edit=new", "/delivery-slots", "/delivery-slots?edit=new", "/users", "/payments", "/analytics", "/coupons", "/coupons?edit=new"]
  .map((path) => `/admin${path}`);

/** The calendar date in India, a number of days from now. */
export const dayFrom = (days) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(Date.now() + days * 86_400_000));
export const testAddress = (fields) => ({ recipientName: "Test Buyer", phone: "+919000000000", building: "Flat 1, Test House", line1: "Example Street", city: "Testville", state: "Test State", postalCode: "400001", ...fields });

/** Another person in a browser of their own. */
export async function person(browser, email) {
  const page = await (await browser.newContext({ baseURL: origin })).newPage();
  await signIn(page, email);
  return page;
}

/** Adds straight to the account that is signed in on this page. */
export async function addToAccount(page, slug, { size, quantity = 1, addOns = [] } = {}) {
  const meal = await answer(await page.request.get(`/api/v1/products/${slug}`));
  return answer(await send(page, "POST", "/cart/items", { productId: meal.id, variantId: size ?? meal.variants[0].id, quantity, addOns }, { "Idempotency-Key": randomUUID() }));
}

/** A made-up delivery area with windows tomorrow, set up through the admin API. `slot` is the first window. */
export async function areaFor(admin, pin, { windows = [{ startTime: "18:00", endTime: "21:00" }] } = {}) {
  const zone = await admin("POST", "/delivery-zones", { name: `Browser test area ${pin}`, postalCodes: [pin], baseFeeMinor: 4900, leadTimeMinutes: 0, deliveryDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"], state: "active" });
  const slots = [];
  for (const window of windows) slots.push(await admin("POST", "/delivery-slots", { zoneId: zone.id, date: dayFrom(1), cutoffMinutes: 60, capacity: 9, ...window }));
  return { zone, slot: slots[0], slots };
}

/** Moves the end of a checkout closer, in the test database, instead of waiting for a quarter of an hour. */
export async function runOut(id, left = 0) {
  const client = await new MongoClient(process.env.FOODBOX_TEST_MONGODB_URI).connect();
  try {
    const db = client.db(databaseName), expiresAt = new Date(Date.now() + left);
    const checkout = await db.collection("checkoutsessions").findOneAndUpdate({ _id: new ObjectId(id) }, { $set: { expiresAt } });
    await db.collection("inventoryreservations").updateOne({ _id: checkout.inventoryReservation }, { $set: { expiresAt } });
    await db.collection("slotreservations").updateOne({ _id: checkout.slotReservation }, { $set: { expiresAt } });
  } finally {
    await client.close();
  }
}

/** Puts a meal into the cart of a visitor, the way the website stores it. The page must be open already. */
export async function addToCart(page, slug, { size, quantity = 1, addOns = [] } = {}) {
  const meal = await answer(await page.request.get(`/api/v1/products/${slug}`));
  const item = { ref: `test-${slug}-${addOns.length}`, productId: meal.id, variantId: size ?? meal.variants[0].id, quantity, addOns, name: meal.name };
  await page.evaluate((entry) => {
    const cart = JSON.parse(localStorage.getItem("foodbox-cart")) ?? { version: 1, items: [], coupon: null, held: {} };
    localStorage.setItem("foodbox-cart", JSON.stringify({ ...cart, items: [...cart.items, entry] }));
  }, item);
}
