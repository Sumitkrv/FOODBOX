// Keeps unfinished box builder selections on this device without personal data, tokens, or prices.
const STORAGE_KEY = "foodbox-box-draft-v1";
const idPattern = /^[a-f0-9]{24}$/;

export function cleanBoxDraft(raw) {
  if (!raw || typeof raw !== "object") return null;
  const planId = idPattern.test(raw.planId ?? "") ? raw.planId : "";
  const menuId = idPattern.test(raw.menuId ?? "") ? raw.menuId : "";
  const servings = Number.isInteger(raw.servings) && raw.servings >= 1 && raw.servings <= 20 ? raw.servings : null;
  const targetMeals = Number.isInteger(raw.targetMeals) && raw.targetMeals >= 1 && raw.targetMeals <= 21 ? raw.targetMeals : null;
  const purchase = raw.purchase === "subscription" ? "subscription" : "once";
  const frequency = ["WEEKLY", "FORTNIGHTLY", "MONTHLY"].includes(raw.frequency) ? raw.frequency : "WEEKLY";
  const billingMode = raw.billingMode === "AUTO_RENEWAL" ? "AUTO_RENEWAL" : "MANUAL_RENEWAL";
  const meals = Array.isArray(raw.meals)
    ? raw.meals
      .filter((item) => item && idPattern.test(item.productId ?? "") && Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 21)
      .slice(0, 21)
      .map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        addOns: Array.isArray(item.addOns)
          ? item.addOns
            .filter((extra) => extra && typeof extra.addOnId === "string" && /^[a-z0-9-]+$/.test(extra.addOnId) && Number.isInteger(extra.quantity) && extra.quantity >= 1 && extra.quantity <= 20)
            .slice(0, 25)
            .map(({ addOnId, quantity }) => ({ addOnId, quantity }))
          : [],
      }))
    : [];
  return { planId, menuId, servings, targetMeals, meals, purchase, frequency, billingMode };
}

export function loadBoxDraft() {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return raw ? cleanBoxDraft(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveBoxDraft(draft) {
  try {
    const cleaned = cleanBoxDraft(draft);
    if (cleaned) globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(cleaned));
  } catch {
    // Storage may be full or disabled; the builder continues in memory.
  }
}

export function clearBoxDraft() {
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
