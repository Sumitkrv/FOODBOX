const homes = { ADMIN: "/admin", DELIVERY_AGENT: "/delivery" };
const staffAreas = { "/admin": "ADMIN", "/delivery": "DELIVERY_AGENT" };
const known = /^\/(?:account|dashboard|admin|delivery|cart|checkout|meal-kits|weekly-menu|build-your-box|product|track)(?:[/?][^\\\s]*)?$/;

/** The page to open after sign-in. Only known pages of this website that the role may see are accepted. */
export function pageAfterSignIn(target, role) {
  const home = homes[role] ?? "/dashboard";
  if (typeof target !== "string" || !known.test(target)) return home;
  const area = Object.keys(staffAreas).find((path) => target.startsWith(path));
  return !area || staffAreas[area] === role ? target : home;
}
