import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { accounts } from "./support/fixtures.js";
import { adminApi, signIn } from "./support/helpers.js";

const status = (page, text) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
const section = (page, name) => page.getByRole("region", { name, exact: true });

async function create(page, kind, singular, fill) {
  await page.goto(`/admin/${kind}`);
  await page.getByRole("link", { name: `New ${singular}` }).click();
  await fill();
  await page.getByRole("button", { name: `Create ${singular}` }).click();
  await status(page, "Created.");
  await expect(page).toHaveURL(/\?edit=[0-9a-f]{24}$/);
}

test("an administrator builds a meal from nothing, and customers see it only after publishing", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, accounts.admin);
  await create(page, "categories", "category", async () => {
    await page.getByLabel(/^Name/).fill("Flow Kits");
    await expect(page.getByLabel("Address name")).toHaveValue("flow-kits");
  });
  // A new category starts hidden, so its first product does not have to be ready.
  await page.getByRole("button", { name: "Activate" }).click();
  await status(page, "Activated.");
  await create(page, "ingredients", "ingredient", async () => {
    await page.getByLabel(/^Name/).fill("Flow Lentils");
    await page.getByRole("checkbox", { name: "Someone checked this allergen list and it is complete" }).check();
  });
  await create(page, "recipes", "recipe", async () => {
    await page.getByLabel(/^Name/).fill("Flow Dal");
    await page.getByLabel(/^Cooking \(minutes\)/).fill("20");
    // Tests share one database. The shop tests count vegetarian meals, so this one is not vegetarian.
    await page.getByLabel("Diet", { exact: true }).selectOption({ label: "Contains egg" });
    await page.getByLabel("Add an ingredient").fill("flow");
    await page.getByRole("button", { name: /^\+ Flow Lentils/ }).click();
    await page.getByLabel(/^Amount/).fill("200");
    await page.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("button", { name: "Add a step" }).click();
    await page.getByLabel(/^What to do/).nth(0).fill("Cook the lentils.");
    await page.getByLabel(/^What to do/).nth(1).fill("Wash the lentils.");
    await page.getByRole("button", { name: "Move step 2 up" }).click();
    await expect(page.getByLabel(/^What to do/).nth(0)).toHaveValue("Wash the lentils.");
  });
  await create(page, "add-ons", "add-on", async () => {
    await page.getByLabel(/^Name/).fill("Flow Raita");
    await page.getByRole("textbox", { name: /^Price/ }).fill("25.50");
    await page.getByLabel(/^Largest quantity/).fill("2");
  });

  // An incomplete draft is saved, but it cannot be published and customers do not see it.
  await page.goto("/admin/products");
  await page.getByRole("link", { name: "New product" }).click();
  await section(page, "Basics").getByLabel(/^Name/).fill("Flow Dal Kit");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f]{24}\/edit$/);
  await status(page, "Created.");
  const shop = await (await browser.newContext()).newPage();
  const address = new URL("/product/flow-dal-kit", page.url()).href;
  await shop.goto(address);
  await expect(shop.getByRole("heading", { name: "We couldn't find this meal" })).toBeVisible();
  await section(page, "Publishing").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /recipe/i })).toBeVisible();

  await section(page, "Basics").getByLabel("Description", { exact: true }).fill("Lentils for a quiet evening.");
  await section(page, "Basics").getByRole("checkbox", { name: "Flow Kits" }).check();
  await section(page, "Pictures").getByLabel("Or a picture of this website").fill("/dal-tadka.jpg");
  await section(page, "Pictures").getByRole("button", { name: "Add picture" }).click();
  await section(page, "Pictures").getByLabel("Main picture: description").fill("A bowl of dal");
  await section(page, "Recipe").getByRole("button", { name: /^\+ Flow Dal/ }).click();
  await section(page, "Sizes and prices").getByRole("button", { name: "Add a size" }).click();
  await section(page, "Sizes and prices").getByLabel(/^Name/).fill("2 servings");
  await section(page, "Sizes and prices").getByLabel(/^Servings/).fill("2");
  await section(page, "Sizes and prices").getByLabel(/^Price/).fill("299.999");
  await section(page, "Add-ons").getByLabel("Add an add-on").fill("flow");
  await section(page, "Add-ons").getByRole("button", { name: /^\+ Flow Raita/ }).click();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(section(page, "Sizes and prices").getByLabel(/^Price/), "the first problem gets the focus").toBeFocused();
  await expect(page.getByText("Enter rupees with at most two decimals, such as 498 or 498.50.")).toBeVisible();
  await section(page, "Sizes and prices").getByLabel(/^Price/).fill("299.50");
  await page.getByRole("button", { name: "Save draft" }).click();
  await status(page, "Saved.");
  await expect(section(page, "Sizes and prices")).toContainText("KIT-FLOW-DAL-KIT-2");

  const preview = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Preview the saved version" }).click();
  await expect((await preview).getByText("customers cannot see this product")).toBeVisible();
  await expect((await preview).getByRole("heading", { level: 1, name: "Flow Dal Kit" })).toBeVisible();
  await expect((await preview).getByTestId("total")).toHaveText("₹299.50");
  await (await preview).close();

  await section(page, "Publishing").getByRole("button", { name: "Publish" }).click();
  await status(page, "Published. Customers can see it now.");
  await shop.goto(address);
  await expect(shop.getByRole("heading", { level: 1, name: "Flow Dal Kit" })).toBeVisible();
  await expect(shop.getByText("Wash the lentils.")).toBeVisible();
  await expect(shop.getByRole("region", { name: "Your selection" })).toContainText("Flow Raita");
  await expect(shop.locator("main"), "nobody counted kits yet, so nothing claims to be in stock").not.toContainText(/in stock/i);
  await shop.goto(new URL("/meal-kits?category=flow-kits", page.url()).href);
  await expect(shop.getByRole("heading", { level: 3, name: "Flow Dal Kit" })).toBeVisible();

  // Leaving with unsaved work asks first.
  await section(page, "Basics").getByLabel(/^Name/).fill("Flow Dal Kit, changed");
  await page.getByRole("link", { name: "Back to the list" }).click();
  await page.getByRole("dialog", { name: "Leave without saving?" }).getByRole("button", { name: "Stay here" }).click();
  await expect(section(page, "Basics").getByLabel(/^Name/)).toHaveValue("Flow Dal Kit, changed");
  await page.getByRole("link", { name: "Back to the list" }).click();
  await page.getByRole("dialog", { name: "Leave without saving?" }).getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL(/\/admin\/products$/);

  // A record that others need cannot be archived, and the page says what needs it.
  await page.goto("/admin/recipes?q=flow");
  await page.getByRole("link", { name: "Edit Flow Dal" }).click();
  await page.getByRole("button", { name: "Archive" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Product: Flow Dal Kit" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 }).locator(".."), "it was not archived").toContainText("active");
});

test("a new price reaches customers, a stale form is refused, and unpublishing hides the meal", async ({ page, browser }) => {
  const admin = await adminApi(browser);
  await signIn(page, accounts.admin);
  await page.goto("/admin/products?q=Test Manage Thali");
  await page.getByRole("link", { name: "Edit Test Manage Thali" }).click();
  const price = section(page, "Sizes and prices").getByLabel(/^Price/);
  await price.fill("512.50");
  await page.getByRole("button", { name: "Save changes" }).click();
  await status(page, "Saved.");
  const shop = await (await browser.newContext()).newPage();
  const address = new URL("/product/test-manage", page.url()).href;
  await shop.goto(address);
  await expect(shop.getByTestId("total")).toHaveText("₹512.50");

  // Someone else saves another field while this form is open.
  const id = page.url().match(/[0-9a-f]{24}/)[0];
  const { version } = await admin("GET", `/products/${id}`);
  await admin("PATCH", `/products/${id}`, { version, shortDescription: "Written by a colleague" });
  await price.fill("499");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Someone else saved this record" })).toBeVisible();
  await expect(price).toHaveValue("499");
  await page.getByRole("button", { name: "Load the latest and keep my changes" }).click();
  await expect(page.getByLabel("Short description")).toHaveValue("Written by a colleague");
  await expect(price).toHaveValue("499");
  await page.getByRole("button", { name: "Save changes" }).click();
  await status(page, "Saved.");
  await shop.reload();
  await expect(shop.getByTestId("total")).toHaveText("₹499.00");

  await page.getByRole("link", { name: "Back to the list" }).click();
  await page.getByLabel("Search by name").fill("Test Manage Thali");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("button", { name: "Unpublish Test Manage Thali" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Unpublish" }).click();
  await status(page, "Test Manage Thali was unpublished.");
  expect((await shop.request.get(new URL("/api/v1/products/test-manage", page.url()).href)).status()).toBe(404);
  await shop.reload();
  await expect(shop.getByRole("heading", { name: "We couldn't find this meal" })).toBeVisible();
  await page.getByRole("button", { name: "Archive Test Manage Thali" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archive" }).click();
  await status(page, "Test Manage Thali was archived.");
  await page.getByRole("button", { name: "Restore Test Manage Thali" }).click();
  await status(page, "Test Manage Thali was restored as a draft.");
});

test("an uploaded picture is checked, previewed, and saved with the product", async ({ page }) => {
  // The browser tests use a stand-in for the image service. Its made-up addresses are answered here.
  const picture = await readFile("public/palak-paneer.jpg");
  await page.route("https://res.cloudinary.com/**", (route) => route.fulfill({ body: picture, contentType: "image/jpeg" }));
  await signIn(page, accounts.admin);
  await page.goto("/admin/products/new");
  await section(page, "Basics").getByLabel(/^Name/).fill("Picture Test");
  const upload = page.getByLabel(/^Upload a picture/);
  await upload.setInputFiles({ name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not a picture") });
  await expect(page.getByRole("alert")).toContainText("readable still image");
  await upload.setInputFiles({ name: "dish.jpg", mimeType: "image/jpeg", buffer: picture });
  await status(page, "Added. Save the form to keep it.");
  await expect.poll(() => section(page, "Pictures").locator("img").evaluate((image) => image.naturalWidth)).toBeGreaterThan(0);
  await page.getByLabel("Main picture: description").fill("A dish from the upload test");
  await page.getByRole("button", { name: "Save draft" }).click();
  await status(page, "Created.");
  await page.reload();
  await expect(page.getByLabel("Main picture: description")).toHaveValue("A dish from the upload test");
  await expect(section(page, "Pictures").locator("img")).toHaveAttribute("src", /^https:\/\/res\.cloudinary\.com\/.+\.webp$/);
});

test("without an image service the form says that uploads are off", async ({ page }) => {
  await page.route("**/api/v1/admin/media/settings", (route) => route.fulfill({ json: { success: true, data: { uploads: false, provider: null, maxBytes: 5_000_000, types: ["image/jpeg"] }, requestId: "test" } }));
  await signIn(page, accounts.admin);
  await page.goto("/admin/products/new");
  await expect(page.getByText("Uploads are off, because no image service is set up on this server.")).toBeVisible();
  await expect(page.getByLabel(/^Upload a picture/)).toHaveCount(0);
});

test("customers cannot open the product administration", async ({ page }) => {
  const adminFiles = [];
  page.on("request", (request) => { if (request.url().includes("/assets/AdminRoutes")) adminFiles.push(request.url()); });
  await signIn(page, accounts.visitor);
  for (const path of ["/admin/products", "/admin/products/new", "/admin/recipes?edit=new"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Access restricted" })).toBeVisible();
  }
  const { data: { csrfToken } } = await (await page.request.get("/api/v1/auth/csrf")).json();
  const reply = await page.request.post("/api/v1/admin/products", { headers: { Origin: new URL(page.url()).origin, "X-CSRF-Token": csrfToken }, data: { name: "Mine", slug: "mine" } });
  expect(reply.status()).toBe(403);
  expect(adminFiles, "customers never download the admin pages").toEqual([]);
});

test("a failed download of the admin pages is explained", async ({ page }) => {
  await signIn(page, accounts.admin);
  await page.route("**/assets/AdminRoutes*.js", (route) => route.abort());
  await page.goto("/admin/products");
  await expect(page.getByText("The administration pages could not be loaded.")).toBeVisible();
  await page.unroute("**/assets/AdminRoutes*.js");
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
  await page.goto("/admin/no-such-page");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/not found|couldn|404|lost/i);
});

test("categories keep the order an administrator gives them", async ({ page, browser }) => {
  await signIn(page, accounts.admin);
  await page.goto("/admin/categories");
  // A category created by another test at the same time may stand at the end.
  await page.getByRole("button", { name: "Move Rice Packs up" }).click();
  await status(page, "Rice Packs is now number 4.");
  const shop = await (await browser.newContext()).newPage();
  await shop.goto(new URL("/meal-kits", page.url()).href);
  const buttons = shop.getByRole("navigation", { name: "Meal kit categories" }).getByRole("button");
  await expect(buttons.filter({ hasText: "Roti Packs" })).toBeVisible();
  const order = await buttons.allTextContents();
  expect(order.findIndex((name) => name.includes("Rice Packs"))).toBeLessThan(order.findIndex((name) => name.includes("Roti Packs")));
});
