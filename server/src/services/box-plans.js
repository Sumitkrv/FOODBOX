import { AddOn, BoxPlan, BoxPlanVersion, Category, DeliveryZone } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { dietTypes } from "../utils/catalog-fields.js";
import { assign, checkRecord, loadRecord, pageMeta, saveChange } from "./admin-records.js";
import { recordAudit } from "./audit.js";
import { planContentProblems } from "./box-pricing.js";

/*
 * Box plans. The plan is a draft that an administrator edits. Publishing copies it into a version that
 * never changes, and every cart box, subscription, and order points at the version it was agreed under.
 */

const contentFields = [
  "name", "description", "image", "minMeals", "maxMeals", "servings", "categories", "diets", "maxPerRecipe", "allowAddOns", "addOnCodes",
  "pricing", "freeDelivery", "couponsAllowed", "zones", "subscriptionEligible", "frequencies", "subscriptionDiscountBps", "autoRenewEligible",
];

const content = (record) => {
  const data = record.toObject ? record.toObject() : record;
  return {
    name: data.name, description: data.description ?? "", ...(data.image && { image: data.image }), minMeals: data.minMeals, maxMeals: data.maxMeals,
    servings: [...data.servings], categories: data.categories.map(String), diets: [...data.diets], maxPerRecipe: data.maxPerRecipe,
    allowAddOns: data.allowAddOns, addOnCodes: [...data.addOnCodes], pricing: data.pricing, freeDelivery: data.freeDelivery, couponsAllowed: data.couponsAllowed,
    zones: data.zones.map(String), subscriptionEligible: data.subscriptionEligible, frequencies: [...data.frequencies],
    subscriptionDiscountBps: data.subscriptionDiscountBps, autoRenewEligible: data.autoRenewEligible,
  };
};

/* ---------- What customers see ---------- */

/** The version of every plan that is on sale now. */
export async function visiblePlans(now = new Date(), session = null) {
  const plans = await BoxPlan.find({ status: "PUBLISHED" }).select("_id sortOrder").sort({ sortOrder: 1, _id: 1 }).limit(50).session(session).lean();
  const versions = await BoxPlanVersion.find({ plan: { $in: plans.map(({ _id }) => _id) }, effectiveAt: { $lte: now } }).sort({ version: -1 }).session(session).lean();
  return plans.flatMap(({ _id }) => versions.find(({ plan }) => String(plan) === String(_id)) ?? []);
}

/** The version of one plan that is on sale now, or null. */
export async function currentPlan(planId, now = new Date(), session = null) {
  if (!await BoxPlan.exists({ _id: planId, status: "PUBLISHED" }).session(session)) return null;
  return BoxPlanVersion.findOne({ plan: planId, effectiveAt: { $lte: now } }).sort({ version: -1 }).session(session).lean();
}

/** A version that somebody agreed to, whatever happened to the plan since. */
export const planVersion = (plan, version, session = null) => BoxPlanVersion.findOne({ plan, version }).session(session).lean();

export const publicPlan = (version) => ({
  id: String(version.plan), code: version.code, version: version.version, ...content(version),
});

export async function listPublicPlans(now = new Date()) {
  return (await visiblePlans(now)).map(publicPlan);
}

/* ---------- Administration ---------- */

const adminView = (plan) => ({
  id: plan.id, code: plan.code, ...content(plan), status: plan.status, publishedVersion: plan.publishedVersion,
  unpublishedChanges: plan.unpublishedChanges, sortOrder: plan.sortOrder, version: plan.__v ?? 0, createdAt: plan.createdAt, updatedAt: plan.updatedAt,
});

export async function listPlanRecords({ status, page, limit }) {
  const filter = status ? { status } : { status: { $ne: "ARCHIVED" } };
  const [rows, total] = await Promise.all([BoxPlan.find(filter).sort({ sortOrder: 1, _id: 1 }).skip((page - 1) * limit).limit(limit), BoxPlan.countDocuments(filter)]);
  return { data: rows.map(adminView), meta: pageMeta(page, limit, total) };
}

export const readPlanRecord = async (id) => adminView(await loadRecord(BoxPlan, id));

async function requireReferences(input, session) {
  const fail = (field, message) => { throw new AppError(422, "VALIDATION_ERROR", "Check the marked fields.", [{ field: `body.${field}`, message }]); };
  const exists = async (Model, filter, ids, field, message) => {
    if (ids?.length && await Model.countDocuments({ ...filter, _id: { $in: ids } }).session(session) !== new Set(ids).size) fail(field, message);
  };
  await exists(Category, {}, input.categories, "categories", "Choose categories that exist.");
  await exists(DeliveryZone, {}, input.zones, "zones", "Choose delivery areas that exist.");
  if (input.diets?.some((diet) => !dietTypes.includes(diet))) fail("diets", "Choose known diet types.");
  if (input.addOnCodes?.length && await AddOn.countDocuments({ slug: { $in: input.addOnCodes } }).session(session) !== input.addOnCodes.length) fail("addOnCodes", "Choose add-ons that exist.");
}

export async function savePlan(id, { version, ...input }, context) {
  const plan = await saveChange(async (session) => {
    const record = id ? await loadRecord(BoxPlan, id, version, session) : new BoxPlan({ code: input.code });
    if (record.status === "ARCHIVED") throw new AppError(409, "PLAN_ARCHIVED", "An archived plan cannot be changed. Create a new one.");
    await requireReferences(input, session);
    const { code, ...fields } = input;
    assign(record, fields);
    record.updatedBy = context.actor;
    if (record.publishedVersion) record.unpublishedChanges = true;
    await checkRecord(record);
    await record.save({ session });
    await recordAudit(session, context, { resourceType: "BOX_PLAN", action: id ? "UPDATED" : "CREATED", resource: record._id, label: record.code, fields: Object.keys(fields) });
    return record;
  }).catch((error) => {
    if (error.code === 11000) throw new AppError(409, "CONFLICT", "Another plan already uses this code.", [{ field: "body.code", message: "Another plan already uses this code." }]);
    throw error;
  });
  return readPlanRecord(plan.id);
}

export async function publishPlan(id, { version, effectiveAt }, context, now = new Date()) {
  await saveChange(async (session) => {
    const plan = await loadRecord(BoxPlan, id, version, session);
    if (plan.status === "ARCHIVED") throw new AppError(409, "PLAN_ARCHIVED", "An archived plan cannot be published.");
    const data = plan.toObject(), problems = planContentProblems(data);
    if (problems.length) throw new AppError(422, "PUBLICATION_BLOCKED", "This plan cannot be published yet.", problems.map(([field, message]) => ({ field: `body.${field}`, message })));
    const number = plan.publishedVersion + 1;
    await BoxPlanVersion.create([{
      plan: plan._id, version: number, code: plan.code, ...Object.fromEntries(contentFields.map((field) => [field, data[field]])),
      effectiveAt: effectiveAt && effectiveAt > now ? effectiveAt : now, publishedBy: context.actor,
    }], { session });
    plan.set({ publishedVersion: number, unpublishedChanges: false, status: "PUBLISHED", updatedBy: context.actor });
    await plan.save({ session });
    await recordAudit(session, context, { resourceType: "BOX_PLAN", action: "PUBLISHED", resource: plan._id, label: `${plan.code} v${number}` });
    return plan;
  });
  return readPlanRecord(id);
}

/** Takes a plan off sale. What was agreed under it stays as it is. */
export async function archivePlan(id, { version }, context) {
  await saveChange(async (session) => {
    const plan = await loadRecord(BoxPlan, id, version, session);
    if (plan.status === "ARCHIVED") return plan;
    plan.set({ status: "ARCHIVED", updatedBy: context.actor });
    await plan.save({ session });
    await recordAudit(session, context, { resourceType: "BOX_PLAN", action: "ARCHIVED", resource: plan._id, label: plan.code });
    return plan;
  });
  return readPlanRecord(id);
}

