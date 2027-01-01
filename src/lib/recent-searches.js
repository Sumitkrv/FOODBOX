// The last few searches, kept only in this browser. Anything that looks like personal data is not kept.
const key = "foodbox-recent-searches";
export const maxSearches = 6;
const tidy = (value) => typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 80) : "";
const personal = (text) => text.includes("@") || (text.match(/\d/g) ?? []).length >= 6;

function clean(values) {
  const seen = new Set();
  return values.map(tidy).filter((text) => {
    const same = text.toLowerCase();
    if (text.length < 2 || personal(text) || seen.has(same)) return false;
    seen.add(same);
    return true;
  }).slice(0, maxSearches);
}

/** Storage may be full, switched off, or changed by hand. None of that may break the page. */
export function readSearches(storage = globalThis.localStorage) {
  try {
    const stored = JSON.parse(storage.getItem(key));
    return Array.isArray(stored) ? clean(stored) : [];
  } catch {
    return [];
  }
}

function write(list, storage) {
  try {
    if (list.length) storage.setItem(key, JSON.stringify(list)); else storage.removeItem(key);
  } catch {
    // The list then lasts only as long as the page.
  }
  return list;
}

export const rememberSearch = (text, storage = globalThis.localStorage) => write(clean([text, ...readSearches(storage)]), storage);
export const forgetSearch = (text, storage = globalThis.localStorage) => write(readSearches(storage).filter((entry) => entry !== text), storage);
export const forgetSearches = (storage = globalThis.localStorage) => write([], storage);
