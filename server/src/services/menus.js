import { randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { BoxPlan, DeliveryZone, MealKit, MenuVersion, Recipe, WeeklyMenu } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dayEnd, dayOf } from "../utils/india-time.js";
import { assign, checkRecord, loadRecord, pageMeta, saveChange } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { productCards } from "./catalog.js";
import { zoneFor } from "./delivery.js";

/*
 * Weekly menus. An administrator edits a draft, and publishing freezes a copy of it as a version.
 * Customers, boxes, and subscriptions only ever see versions, so editing a menu changes nothing that
 * somebody has already chosen from. Every "now" comes from the caller, for tests of the calendar.
 */

const contentFields = ["title", "description", "startDate", "endDate", "selectionDeadline", "zones", "plans", "entries"];
const longestDays = 14;

/* ---------- What customers see ---------- */

/** The newest version of every menu that customers may see now, for delivery weeks that are not over. */
export async function visibleVersions(now = new Date(), session = null) {
  const rows = await MenuVersion.aggregate([
    { $match: { effectiveAt: { $lte: now } } },
    { $sort: { menu: 1, version: -1 } },
    { $group: { _id: "$menu", newest: { $first: "$$ROOT" } } },
    { $replaceRoot: { newRoot: "$newest" } },
    { $match: { endDate: { $gte: dayOf(now) } } },
    { $lookup: { from: WeeklyMenu.collection.name, localField: "menu", foreignField: "_id", as: "record" } },
    { $match: { "record.status": { $ne: "ARCHIVED" } } },
    { $project: { record: 0 } },
    { $sort: { startDate: 1, _id: 1 } },
  ]).session(session);
  return rows;
}

const namesZone = (version, zone) => version.zones.some((id) => String(id) === String(zone));
const overlaps = (a, b) => a.startDate <= b.endDate && b.startDate <= a.endDate;

/**
 * The menus of one delivery area. A menu that names the area replaces a menu for every area in the
 * same week. Without an area, only the menus for every area count.
 */
export function menusFor(versions, zone) {
  const general = versions.filter((version) => !version.zones.length);
  if (!zone) return general;
  const named = versions.filter((version) => namesZone(version, zone));
  return [...named, ...general.filter((version) => !named.some((other) => overlaps(version, other)))].sort((a, b) => a.startDate < b.startDate ? -1 : 1);
}

/** The menu of one delivery date in one area, or null. */
export const menuForDate = (versions, zone, date) => menusFor(versions, zone).find((version) => version.startDate <= date && date <= version.endDate) ?? null;

export const selectionOpen = (version, now = new Date()) => version.selectionDeadline > now;

/** One version of a menu as it was published, for a choice that was made from it. */
export const menuVersion = (menu, version, session = null) => MenuVersion.findOne({ menu, version }).session(session).lean();

/** The version that customers see now, for a choice that is being made. */
export async function currentVersion(menuId, now = new Date(), session = null) {
  const record = await WeeklyMenu.findById(menuId).select("status").session(session).lean();
  if (!record || record.status === "ARCHIVED") return null;
  return MenuVersion.findOne({ menu: menuId, effectiveAt: { $lte: now } }).sort({ version: -1 }).session(session).lean();
}

const weekView = (version, now) => ({
  id: String(version.menu), code: version.code, version: version.version, title: version.title, ...(version.description && { description: version.description }),
  startDate: version.startDate, endDate: version.endDate, selectionDeadline: version.selectionDeadline,
  status: selectionOpen(version, now) ? "PUBLISHED" : "CLOSED", current: version.startDate <= dayOf(now),
  areaSpecific: version.zones.length > 0, meals: version.entries.length,
});

/** The published weeks, this one and those to come. With a PIN code, those of its area. */
export async function listWeeks({ pincode } = {}, now = new Date()) {
  const zone = pincode ? await zoneFor(pincode) : null;
  const versions = menusFor(await visibleVersions(now), zone?._id);
  return versions.map((version) => weekView(version, now));
}

/** One published week with its meals, taken from the catalogue as it is now. */
export async function readWeek(menuId, now = new Date()) {
  const version = await currentVersion(menuId, now);
  if (!version || version.endDate < dayOf(now)) throw new AppError(404, "MENU_NOT_FOUND", "This weekly menu is not available.");
  const kits = await MealKit.find({ _id: { $in: version.entries.map(({ mealKit }) => mealKit) }, status: "published" })
    .select("slug name shortDescription description photos recipe categories configurations addOns facts featured currency ratingAverage ratingCount").lean();
  const cards = await productCards(kits);
  const meals = version.entries.flatMap((entry) => {
    const card = cards.get(String(entry.mealKit));
    if (!card) return [];
    const offered = card.variants.filter(({ id }) => !entry.skus.length || entry.skus.includes(id));
    if (!offered.length) return [];
    const stocked = offered.filter(({ available }) => available);
    const state = !entry.available ? "UNAVAILABLE" : stocked.length ? "AVAILABLE" : offered.some(({ availability }) => availability === "UNKNOWN") ? "UNKNOWN" : "UNAVAILABLE";
    return [{
      productId: card.id, slug: card.slug, name: card.name, shortDescription: card.shortDescription, ...(card.image && { image: card.image, imageAlt: card.imageAlt }),
      categories: card.categories, ...(card.cuisine && { cuisine: card.cuisine }), ...(card.difficulty && { difficulty: card.difficulty }),
      ...(card.cookTimeMinutes && { cookTimeMinutes: card.cookTimeMinutes }), ...(card.prepMinutes !== undefined && { prepMinutes: card.prepMinutes }),
      dietType: card.dietType, dietaryTags: card.dietaryTags, nutritionPerServing: card.nutritionPerServing, allergens: card.allergens,
      variants: offered.map(({ id, label, servings, priceMinor, available }) => ({ id, label, servings, priceMinor, available: entry.available && available })),
      addOns: card.addOns, premiumMinor: entry.premiumMinor, maxPerBox: entry.maxPerBox, availability: state,
    }];
  });
  return { ...weekView(version, now), meals: meals.length, items: meals, serverTime: now };
}

/* ---------- Administration ---------- */

const adminView = (menu) => ({
  id: menu.id, code: menu.code, title: menu.title, description: menu.description ?? "", startDate: menu.startDate, endDate: menu.endDate,
  selectionDeadline: menu.selectionDeadline, zones: menu.zones.map(String), plans: menu.plans.map(String),
  entries: menu.entries.map((entry) => ({ productId: String(entry.mealKit), skus: [...entry.skus], premiumMinor: entry.premiumMinor, maxPerBox: entry.maxPerBox, available: entry.available })),
  status: menu.status, publishedVersion: menu.publishedVersion, ...(menu.publishedAt && { publishedAt: menu.publishedAt }),
  unpublishedChanges: menu.unpublishedChanges, version: menu.__v ?? 0, createdAt: menu.createdAt, updatedAt: menu.updatedAt,
});

/** Brings the labels of the menus up to date. What customers see never depends on this. */
export async function refreshMenuStatuses(now = new Date()) {
  const open = await WeeklyMenu.find({ status: { $in: ["SCHEDULED", "PUBLISHED"] } }).limit(200);
  for (const menu of open) {
    const version = await currentVersion(menu._id, now);
    const status = !version ? "SCHEDULED" : selectionOpen(version, now) ? "PUBLISHED" : "CLOSED";
    if (status !== menu.status) await WeeklyMenu.updateOne({ _id: menu._id, status: menu.status }, { $set: { status } });
  }
}

export async function listMenus({ status, page, limit }, now = new Date()) {
  await refreshMenuStatuses(now);
  const filter = status ? { status } : { status: { $ne: "ARCHIVED" } };
  const [rows, total] = await Promise.all([
    WeeklyMenu.find(filter).sort({ startDate: -1, _id: -1 }).skip((page - 1) * limit).limit(limit),
    WeeklyMenu.countDocuments(filter),
  ]);
  return { data: rows.map(adminView), meta: pageMeta(page, limit, total) };
}

export async function readMenu(id) {
  const menu = await loadRecord(WeeklyMenu, id);
  const kits = await MealKit.find({ _id: { $in: menu.entries.map(({ mealKit }) => mealKit) } }).select("name status configurations.sku configurations.label configurations.servings configurations.enabled").lean();
  return {
    ...adminView(menu),
    products: kits.map((kit) => ({ id: String(kit._id), name: kit.name, status: kit.status, variants: kit.configurations.filter(({ enabled }) => enabled).map(({ sku, label, servings }) => ({ sku, label, servings })) })),
  };
}

const toRecord = (input) => ({ ...input, ...(input.entries && { entries: input.entries.map(({ productId, ...entry }) => ({ ...entry, mealKit: productId })) }) });

export async function saveMenu(id, { version, ...input }, context, now = new Date()) {
  const menu = await saveChange(async (session) => {
    const record = id ? await loadRecord(WeeklyMenu, id, version, session) : new WeeklyMenu({ code: `WM-${input.startDate}-${randomBytes(3).toString("hex").toUpperCase()}` });
    if (record.status === "ARCHIVED") throw new AppError(409, "MENU_ARCHIVED", "An archived menu cannot be changed. Create a new one.");
    assign(record, toRecord(input));
    record.updatedBy = context.actor;
    if (record.publishedVersion) record.unpublishedChanges = true;
    await checkRecord(record);
    await record.save({ session });
    await recordAudit(session, context, { resourceType: "MENU", action: id ? "UPDATED" : "CREATED", resource: record._id, label: record.code, fields: Object.keys(input) });
    return record;
  });
  return readMenu(menu.id);
}

const blocked = (problems) => new AppError(422, "PUBLICATION_BLOCKED", "This menu cannot be published yet.", problems.map(([field, message]) => ({ field: `body.${field}`, message })));

/** Everything that has to be true before customers may choose from a menu. */
async function publicationProblems(menu, effectiveAt, now, session) {
  const problems = [], add = (field, message) => problems.push([field, message]);
  if (menu.endDate < dayOf(now)) add("endDate", "This week is over already.");
  if (menu.selectionDeadline <= effectiveAt) add("selectionDeadline", "The selection deadline must be after the moment of publication.");
  if (menu.selectionDeadline > dayEnd(menu.endDate)) add("selectionDeadline", "The selection deadline cannot be after the delivery week.");
  if ((dayEnd(menu.endDate) - dayEnd(menu.startDate)) / 86_400_000 >= longestDays) add("endDate", `A menu covers at most ${longestDays} days.`);
  if (!menu.entries.length) add("entries", "Add at least one meal.");
  const kits = new Map((await MealKit.find({ _id: { $in: menu.entries.map(({ mealKit }) => mealKit) } }).select("name status recipe configurations").session(session).lean()).map((kit) => [String(kit._id), kit]));
  const recipes = new Set((await Recipe.find({ _id: { $in: [...kits.values()].map(({ recipe }) => recipe).filter(Boolean) }, active: true }).select("_id").session(session).lean()).map(({ _id }) => String(_id)));
  for (const entry of menu.entries) {
    const kit = kits.get(String(entry.mealKit));
    if (!kit || kit.status !== "published" || !recipes.has(String(kit.recipe))) {
      add("entries", `${kit?.name ?? "A meal"} is not on sale. Only published meals with an active recipe can be on a menu.`);
      continue;
    }
    const enabled = kit.configurations.filter((variant) => variant.enabled).map(({ sku }) => sku);
    if (entry.skus.some((sku) => !enabled.includes(sku))) add("entries", `${kit.name} has no such serving size on sale.`);
  }
  if (menu.zones.length && await DeliveryZone.countDocuments({ _id: { $in: menu.zones }, status: "active" }).session(session) !== menu.zones.length) add("zones", "Choose active delivery areas.");
  if (menu.plans.length && await BoxPlan.countDocuments({ _id: { $in: menu.plans }, status: { $ne: "ARCHIVED" } }).session(session) !== menu.plans.length) add("plans", "Choose box plans that exist.");
  return problems;
}

/** Two menus for the same areas and days would leave it open which one a customer gets. */
async function conflictsWith(menu, session) {
  const rows = await MenuVersion.aggregate([
    { $match: { menu: { $ne: menu._id } } },
    { $sort: { menu: 1, version: -1 } },
    { $group: { _id: "$menu", newest: { $first: "$$ROOT" } } },
    { $replaceRoot: { newRoot: "$newest" } },
    { $match: { startDate: { $lte: menu.endDate }, endDate: { $gte: menu.startDate } } },
    { $lookup: { from: WeeklyMenu.collection.name, localField: "menu", foreignField: "_id", as: "record" } },
    { $match: { "record.status": { $ne: "ARCHIVED" } } },
  ]).session(session);
  return rows.filter((other) => menu.zones.length ? menu.zones.some((zone) => namesZone(other, zone)) : !other.zones.length);
}

export async function publishMenu(id, { version, publishAt }, context, now = new Date()) {
  const effectiveAt = publishAt && publishAt > now ? publishAt : now;
  await saveChange(async (session) => {
    // Every publication writes this one record, so that two at the same moment cannot both pass the conflict check.
    await mongoose.connection.collection("locks").updateOne({ _id: "menu-publication" }, { $inc: { count: 1 } }, { upsert: true, session });
    const menu = await loadRecord(WeeklyMenu, id, version, session);
    if (menu.status === "ARCHIVED") throw new AppError(409, "MENU_ARCHIVED", "An archived menu cannot be published.");
    const problems = await publicationProblems(menu, effectiveAt, now, session);
    if (problems.length) throw blocked(problems);
    const [other] = await conflictsWith(menu, session);
    if (other) throw new AppError(409, "MENU_CONFLICT", `"${other.title}" (${other.startDate} to ${other.endDate}) already covers some of these days for the same areas.`);
    const number = menu.publishedVersion + 1, content = menu.toObject();
    await MenuVersion.create([{ menu: menu._id, version: number, code: menu.code, ...Object.fromEntries(contentFields.map((field) => [field, content[field]])), effectiveAt, publishedBy: context.actor }], { session });
    const visible = number > 1 && await MenuVersion.exists({ menu: menu._id, effectiveAt: { $lte: now } }).session(session);
    menu.set({ publishedVersion: number, publishedAt: now, unpublishedChanges: false, status: effectiveAt > now && !visible ? "SCHEDULED" : "PUBLISHED", updatedBy: context.actor });
    await menu.save({ session });
    await recordAudit(session, context, { resourceType: "MENU", action: "PUBLISHED", resource: menu._id, label: `${menu.code} v${number}` });
    return menu;
  });
  return readMenu(id);
}

export async function archiveMenu(id, { version }, context) {
  await saveChange(async (session) => {
    const menu = await loadRecord(WeeklyMenu, id, version, session);
    if (menu.status === "ARCHIVED") return menu;
    menu.set({ status: "ARCHIVED", updatedBy: context.actor });
    await menu.save({ session });
    await recordAudit(session, context, { resourceType: "MENU", action: "ARCHIVED", resource: menu._id, label: menu.code });
    return menu;
  });
  return readMenu(id);
}

