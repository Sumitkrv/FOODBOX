import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { buildRouteSeo } from "@/lib/seo";

function setMeta(selector, attrs, value) {
  let tag = document.head.querySelector(selector);
  if (!tag) {
    tag = document.createElement("meta");
    for (const [k, v] of Object.entries(attrs)) tag.setAttribute(k, v);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", value);
}

/** Keeps document title, description, robots directive, canonical link, and Open Graph tags synced per route. */
export function RouteSeo() {
  const { pathname } = useLocation();
  useEffect(() => {
    const seo = buildRouteSeo(pathname, window.location.origin);
    document.title = seo.title;
    setMeta('meta[name="description"]', { name: "description" }, seo.description);
    setMeta('meta[name="robots"]', { name: "robots" }, seo.robots);
    setMeta('meta[property="og:title"]', { property: "og:title" }, seo.title);
    setMeta('meta[property="og:description"]', { property: "og:description" }, seo.description);
    setMeta('meta[property="og:type"]', { property: "og:type" }, "website");
    setMeta('meta[property="og:url"]', { property: "og:url" }, seo.canonical);
    let canonical = document.head.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    canonical.setAttribute("href", seo.canonical);
  }, [pathname]);
  return null;
}

/** Injects structured data script safely via textContent (never dangerouslySetInnerHTML). */
export function JsonLd({ data }) {
  useEffect(() => {
    if (!data) return undefined;
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(data);
    document.head.appendChild(script);
    return () => script.remove();
  }, [data]);
  return null;
}
