/*
 * A visitor who wanted to save a meal has to sign in first. The wish waits in this tab, so it also
 * survives the way through Google. It expires, because half an hour later nobody expects it.
 */
const key = "foodbox-wish";
const lifetime = 30 * 60_000;

/** Every request about the saved meals of one person. */
export const wishKeys = (user) => ({ predicate: ({ queryKey }) => queryKey[0] === "private" && queryKey[1] === user && String(queryKey[2]).startsWith("/wishlist") });

export function rememberWish({ id, name }) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ id, name, at: Date.now() }));
  } catch { /* Signing in still works. Only the heart has to be pressed again. */ }
}

/** Reads the wish once and forgets it. */
export function takeWish(now = Date.now()) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    sessionStorage.removeItem(key);
    const { id, name, at } = JSON.parse(raw);
    return /^[a-f0-9]{24}$/.test(id) && now - at >= 0 && now - at < lifetime ? { id, name: String(name).slice(0, 120) } : null;
  } catch {
    return null;
  }
}
