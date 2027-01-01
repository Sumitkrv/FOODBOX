import { Category, Coupon, MealKit, User } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { assign, changedFields, checkRecord, escapePattern, fieldError, loadRecord, pageMeta, saveChange } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { couponPhase, discountFor } from "./coupon-rules.js";
import { usageOf } from "./coupons.js";

const statusOf = { active: "active", inactive: "disabled", archived: "archived" };
const stateOf = (status) => ({ active: "active", archived: "archived" })[status] ?? "inactive";
const stateActions = { active: "ACTIVATED", inactive: "DEACTIVATED", archived: "ARCHIVED" };

function phaseFilter(phase, now = new Date()) {
  const open = { expiresAt: { $gt: now } };
  return {
    running: { status: "active", startsAt: { $lte: now }, ...open },
    scheduled: { status: "active", startsAt: { $gt: now }, ...open },
    inactive: { status: { $in: ["draft", "disabled"] }, ...open },
    expired: { status: { $ne: "archived" }, expiresAt: { $lte: now } },
    archived: { status: "archived" },
  }[phase] ?? { status: { $ne: "archived" } };
}

const namesOf = async (Model, ids) => new Map((await Model.find({ _id: { $in: ids } }).select("name").lean()).map(({ _id, name }) => [String(_id), name]));

async function present(coupons) {
  const all = (field) => coupons.flatMap((coupon) => coupon[field] ?? []);
  const [usage, products, categories, people] = await Promise.all([
    usageOf(coupons), namesOf(MealKit, all("products")), namesOf(Category, all("categories")), namesOf(User, all("createdBy").concat(all("updatedBy"))),
  ]);
  const named = (ids, names) => (ids ?? []).map((id) => ({ id: String(id), name: names.get(String(id)) ?? "Missing record" }));
  return coupons.map((coupon) => ({
    id: String(coupon._id), code: coupon.code, description: coupon.description, state: stateOf(coupon.status), phase: couponPhase(coupon),
    discountType: coupon.discountType, amountMinor: coupon.amountMinor, discountBasisPoints: coupon.discountBasisPoints, maxDiscountMinor: coupon.maxDiscountMinor,
    minimumSubtotalMinor: coupon.minimumSubtotalMinor, products: named(coupon.products, products), categories: named(coupon.categories, categories),
    startsAt: coupon.startsAt, expiresAt: coupon.expiresAt, totalLimit: coupon.totalLimit, perCustomerLimit: coupon.perCustomerLimit,
    firstOrderOnly: coupon.firstOrderOnly, usage: usage.get(String(coupon._id)), version: coupon.__v ?? 0,
    createdBy: people.get(String(coupon.createdBy)), updatedBy: people.get(String(coupon.updatedBy)), createdAt: coupon.createdAt, updatedAt: coupon.updatedAt,
  }));
}

export async function listCoupons({ q, phase, page, limit }) {
  const pattern = q && { $regex: escapePattern(q), $options: "i" };
  const filter = { ...phaseFilter(phase), ...(pattern && { $or: [{ code: pattern }, { description: pattern }] }) };
  const [coupons, total] = await Promise.all([
    Coupon.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Coupon.countDocuments(filter),
  ]);
  return { data: await present(coupons), meta: pageMeta(page, limit, total) };
}

export async function getCoupon(id) {
  return (await present([(await loadRecord(Coupon, id)).toObject()]))[0];
}

/** A coupon may name only products and categories that exist. */
async function checkList(Model, ids, field, session) {
  if (ids && await Model.countDocuments({ _id: { $in: ids } }).session(session) !== ids.length) throw fieldError(field, "Choose records from the list.");
}

/**
 * Creates or changes a coupon. A new rule counts from now on: orders keep the discount they were
 * placed with. Switching a coupon on or off is recorded as an action of its own.
 */
export async function saveCoupon(id, { version, state, productIds, categoryIds, ...fields }, context) {
  try {
    const saved = await saveChange(async (session) => {
      const coupon = id ? await loadRecord(Coupon, id, version, session) : new Coupon({ createdBy: context.actor });
      const { isNew } = coupon, before = stateOf(coupon.status);
      if (!isNew && fields.discountType && fields.discountType !== coupon.discountType) coupon.set({ amountMinor: undefined, discountBasisPoints: undefined, maxDiscountMinor: undefined });
      await checkList(MealKit, productIds, "productIds", session);
      await checkList(Category, categoryIds, "categoryIds", session);
      assign(coupon, { ...fields, products: productIds, categories: categoryIds, status: statusOf[state] ?? (isNew ? "disabled" : undefined) });
      await checkRecord(coupon);
      const changes = changedFields(coupon), after = stateOf(coupon.status);
      if (!isNew && !changes.length) return coupon._id;
      coupon.updatedBy = context.actor;
      await coupon.save({ session });
      const record = (action, names) => recordAudit(session, context, { resourceType: "COUPON", action, resource: coupon._id, label: coupon.code, fields: names });
      const edited = changes.filter((name) => name !== "status");
      if (isNew) await record("CREATED", changes);
      else if (edited.length) await record("UPDATED", edited);
      if (after !== before) await record(stateActions[after], ["status"]);
      return coupon._id;
    });
    return await getCoupon(saved);
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.code) throw error;
    const message = "Another coupon already uses this code.";
    throw new AppError(409, "CONFLICT", message, [{ field: "body.code", message }], error);
  }
}

/** What a rule would give for an amount, calculated by the same function that prices a cart. */
export function previewRule({ sampleMinor, minimumSubtotalMinor, ...rule }) {
  const reached = sampleMinor >= minimumSubtotalMinor;
  const discountMinor = reached ? discountFor(rule, sampleMinor) : 0;
  return { sampleMinor, minimumReached: reached, discountMinor, totalMinor: sampleMinor - discountMinor };
}
