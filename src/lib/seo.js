// Pure route-aware SEO metadata and strictly factual JSON-LD builders.
// Never invents ratings, review counts, prices, addresses, or return policies.

export const DEFAULT_ORIGIN = "https://foodbox-two.vercel.app";
const DEFAULT_TITLE = "FOODBOX — Indian Meal Kits to Cook at Home";
const DEFAULT_DESCRIPTION = "FOODBOX delivers Indian meal kits with pre-portioned ingredients and step-by-step recipes, so you can cook fresh meals at home without the grocery run.";

const PUBLIC_META = Object.freeze({
  "/": {
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  "/meal-kits": {
    title: "Meal Kits Menu | FOODBOX",
    description: "Browse Indian meal kits by category, diet, spice level, servings, and cooking time with transparent server-confirmed prices.",
  },
  "/weekly-menu": {
    title: "Weekly Menu | FOODBOX",
    description: "Explore published weekly rotating Indian meal menus with cooking times, servings, and honest allergen information.",
  },
  "/build-your-box": {
    title: "Build Your Own Box | FOODBOX",
    description: "Choose a box plan, serving size, and recipes from the current weekly menu for one-time delivery or subscription.",
  },
  "/help": {
    title: "Help Center | FOODBOX",
    description: "Search published guides and answers for FOODBOX orders, weekly boxes, delivery windows, payments, and account security.",
  },
  "/about": {
    title: "About FOODBOX",
    description: "Learn how FOODBOX portions fresh ingredients and step-by-step Indian recipes for convenient home cooking.",
  },
  "/contact": {
    title: "Contact & Support | FOODBOX",
    description: "Find FOODBOX support options for orders, deliveries, and account enquiries.",
  },
  "/terms": {
    title: "Terms of Service | FOODBOX",
    description: "Read the terms governing FOODBOX meal-kit orders, cancellations, and website usage.",
  },
  "/privacy": {
    title: "Privacy Policy | FOODBOX",
    description: "Understand how FOODBOX handles account, order, and communication preference data.",
  },
});

const NOINDEX_PREFIXES = [
  "/admin",
  "/account",
  "/dashboard",
  "/delivery",
  "/delivery-agent",
  "/checkout",
  "/cart",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/resend-verification",
  "/track",
  "/404",
];

export function isNoIndexRoute(pathname = "/") {
  return NOINDEX_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function buildRouteSeo(pathname = "/", origin = DEFAULT_ORIGIN) {
  const cleanOrigin = origin.replace(/\/$/, "");
  const cleanPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const noindex = isNoIndexRoute(cleanPath);
  const preset = PUBLIC_META[cleanPath];
  const isProduct = cleanPath.startsWith("/product/");
  const title = preset?.title ?? (isProduct ? "Meal Kit Details | FOODBOX" : noindex ? "FOODBOX" : DEFAULT_TITLE);
  const description = preset?.description ?? DEFAULT_DESCRIPTION;
  return {
    title,
    description,
    canonical: `${cleanOrigin}${cleanPath}`,
    robots: noindex ? "noindex,nofollow" : "index,follow",
    noindex,
  };
}

export function buildOrganizationJsonLd(origin = DEFAULT_ORIGIN) {
  const cleanOrigin = origin.replace(/\/$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "FOODBOX",
    url: cleanOrigin,
    description: DEFAULT_DESCRIPTION,
  };
}

export function buildWebSiteJsonLd(origin = DEFAULT_ORIGIN) {
  const cleanOrigin = origin.replace(/\/$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "FOODBOX",
    url: cleanOrigin,
    potentialAction: {
      "@type": "SearchAction",
      target: `${cleanOrigin}/meal-kits?q={search_term_string}`,
      "query-input": "required name=search_term_string",
    },
  };
}

/**
 * Builds truthful Product + Offer (+ optional BreadcrumbList) JSON-LD from server data.
 * Converts integer paise (`priceMinor`) to INR decimal string. Omits aggregateRating when count is 0.
 */
export function buildProductJsonLd(kit, origin = DEFAULT_ORIGIN) {
  if (!kit?.name || !kit?.slug) return null;
  const cleanOrigin = origin.replace(/\/$/, "");
  const url = `${cleanOrigin}/product/${kit.slug}`;
  const enabledVariants = (kit.variants ?? []).filter((v) => v.enabled !== false && Number.isInteger(v.priceMinor));
  const lowestMinor = enabledVariants.length ? Math.min(...enabledVariants.map((v) => v.priceMinor)) : null;
  const product = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: kit.name,
    url,
    ...(kit.shortDescription && { description: kit.shortDescription }),
    ...(kit.photos?.[0]?.url && { image: kit.photos[0].url }),
    ...(lowestMinor !== null && {
      offers: {
        "@type": "Offer",
        priceCurrency: "INR",
        price: (lowestMinor / 100).toFixed(2),
        availability: kit.available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        url,
      },
    }),
    ...(kit.rating?.count > 0 && kit.rating?.average > 0 && {
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: kit.rating.average.toFixed(1),
        reviewCount: kit.rating.count,
      },
    }),
  };
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: cleanOrigin },
      { "@type": "ListItem", position: 2, name: "Meal Kits", item: `${cleanOrigin}/meal-kits` },
      { "@type": "ListItem", position: 3, name: kit.name, item: url },
    ],
  };
  return [product, breadcrumb];
}
