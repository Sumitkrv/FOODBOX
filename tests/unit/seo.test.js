import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  buildOrganizationJsonLd, buildProductJsonLd, buildRouteSeo, buildWebSiteJsonLd, isNoIndexRoute,
} from "../../src/lib/seo.js";

test("route SEO assigns noindex to private/auth/transactional routes and index to public routes", () => {
  for (const path of ["/login", "/register", "/cart", "/checkout", "/account", "/account/orders", "/dashboard", "/admin/orders", "/delivery-agent", "/track"]) {
    assert.equal(isNoIndexRoute(path), true, path);
    assert.equal(buildRouteSeo(path).robots, "noindex,nofollow", path);
  }
  for (const path of ["/", "/meal-kits", "/weekly-menu", "/build-your-box", "/help", "/about", "/contact", "/terms", "/privacy"]) {
    assert.equal(isNoIndexRoute(path), false, path);
    assert.equal(buildRouteSeo(path).robots, "index,follow", path);
  }
  assert.equal(buildRouteSeo("/meal-kits", "https://foodbox-two.vercel.app").canonical, "https://foodbox-two.vercel.app/meal-kits");
});

test("Product JSON-LD converts integer paise accurately and omits fabricated ratings when empty", () => {
  const [product, breadcrumb] = buildProductJsonLd({
    name: "Palak Paneer",
    slug: "palak-paneer",
    shortDescription: "Fresh spinach curry kit",
    available: true,
    variants: [{ sku: "PP-2", priceMinor: 49900, enabled: true }, { sku: "PP-4", priceMinor: 89900, enabled: true }],
    rating: { count: 0, average: 0 },
  }, "https://foodbox-two.vercel.app");

  assert.equal(product.offers.priceCurrency, "INR");
  assert.equal(product.offers.price, "499.00");
  assert.equal(product.offers.availability, "https://schema.org/InStock");
  assert.equal("aggregateRating" in product, false);
  assert.equal(breadcrumb["@type"], "BreadcrumbList");

  const [withRating] = buildProductJsonLd({
    name: "Dal Tadka", slug: "dal-tadka", available: false,
    variants: [{ sku: "DT-2", priceMinor: 29900, enabled: true }],
    rating: { count: 4, average: 4.5 },
  });
  assert.equal(withRating.offers.availability, "https://schema.org/OutOfStock");
  assert.deepEqual(withRating.aggregateRating, { "@type": "AggregateRating", ratingValue: "4.5", reviewCount: 4 });

  assert.equal(buildOrganizationJsonLd()["@type"], "Organization");
  assert.equal(buildWebSiteJsonLd()["@type"], "WebSite");
});

test("robots.txt and sitemap.xml exclude private routes", () => {
  const robots = readFileSync(new URL("../../public/robots.txt", import.meta.url), "utf8");
  const sitemap = readFileSync(new URL("../../public/sitemap.xml", import.meta.url), "utf8");
  for (const blocked of ["/admin", "/account", "/checkout", "/cart", "/delivery-agent"]) {
    assert.match(robots, new RegExp(`Disallow: ${blocked}`));
    assert.doesNotMatch(sitemap, new RegExp(`<loc>[^<]*${blocked}`));
  }
});
