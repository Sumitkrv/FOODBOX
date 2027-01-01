import { createHash } from "node:crypto";
import { z } from "zod";
import { WebhookEvent } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { applyPayment } from "./payment-finalization.js";
import { toPayment, toRefund } from "./razorpay-provider.js";
import { applyRefund } from "./refunds.js";
import { reconcileByProvider } from "./subscription-billing.js";

/*
 * Messages from the gateway. The signature is checked over the bytes as they arrived. The event is saved
 * before it is answered, then processed: a failure or a restart leaves it to be processed again. The same
 * event is processed once, and order of arrival does not matter.
 */

const id = z.string().min(1).max(160);
const short = z.string().max(120).nullish();
const paymentEntity = z.object({
  id, amount: z.number().int().nonnegative(), currency: z.string().length(3), status: z.enum(["created", "authorized", "captured", "refunded", "failed"]),
  order_id: id.nullish(), method: short, captured: z.boolean().nullish(), error_code: short, error_reason: short, created_at: z.number().nullish(),
});
const refundEntity = z.object({
  id, amount: z.number().int().positive(), currency: z.string().length(3), payment_id: id, status: z.enum(["pending", "processed", "failed"]),
  receipt: z.string().max(40).nullish(), created_at: z.number().nullish(),
});
const message = z.object({
  event: z.string().min(1).max(80),
  payload: z.object({ payment: z.object({ entity: z.unknown() }).optional(), refund: z.object({ entity: z.unknown() }).optional(), subscription: z.object({ entity: z.unknown() }).optional() }),
});

const paymentEvents = new Set(["payment.authorized", "payment.captured", "payment.failed", "order.paid"]);
const refundEvents = new Set(["refund.created", "refund.processed", "refund.failed"]);
const subscriptionEvents = new Set(["authenticated", "activated", "charged", "completed", "updated", "pending", "halted", "cancelled", "paused", "resumed"].map((name) => `subscription.${name}`));
const subscriptionEntity = z.object({ id, status: z.string().max(40) });
const keepDays = 180, retries = 8;

/** Takes only what the processing needs. Email, phone number, and payment address are not copied. */
function facts(event, payload) {
  const read = (entity, shape) => {
    const result = shape.safeParse(entity);
    if (!result.success) throw new AppError(422, "VALIDATION_ERROR", "This event does not have the expected fields.");
    return result.data;
  };
  if (paymentEvents.has(event)) {
    const { createdAt, refundedMinor, ...payment } = toPayment(read(payload.payment?.entity, paymentEntity));
    return { payment: { ...payment, createdAt } };
  }
  if (refundEvents.has(event)) return { refund: toRefund(read(payload.refund?.entity, refundEntity)) };
  // The message only says where to look. The state and the money are read from the gateway, so that an
  // old or out-of-order message can do no harm.
  if (subscriptionEvents.has(event)) return { providerSubscriptionId: read(payload.subscription?.entity, subscriptionEntity).id };
  return {};
}

export async function receiveWebhook({ rawBody, signature, eventId }, provider, logger, config) {
  if (!provider?.canReceiveWebhooks) throw new AppError(503, "PAYMENT_CONFIGURATION_INVALID", "Webhooks are not set up.");
  if (!Buffer.isBuffer(rawBody) || !provider.verifyWebhook(rawBody, signature)) {
    throw new AppError(400, "PAYMENT_SIGNATURE_INVALID", "The signature of this message is not valid.");
  }
  let body;
  try {
    body = JSON.parse(rawBody.toString("utf8"));
  } catch {
    throw new AppError(400, "INVALID_JSON", "The request body is not valid JSON.");
  }
  const parsed = message.safeParse(body);
  if (!parsed.success) throw new AppError(422, "VALIDATION_ERROR", "This event does not have the expected fields.");
  const { event, payload } = parsed.data, bodyDigest = createHash("sha256").update(rawBody).digest("hex");
  // Without an identifier, the content of the message is what makes it the same message.
  const key = /^[\w.:-]{1,200}$/.test(eventId ?? "") ? eventId : `body-${bodyDigest}`;

  let record;
  try {
    record = await WebhookEvent.create({
      provider: provider.id, eventId: key, event, bodyDigest, ...facts(event, payload),
      availableAt: new Date(Date.now() + 30_000), purgeAt: new Date(Date.now() + keepDays * 86_400_000),
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    record = await WebhookEvent.findOne({ provider: provider.id, eventId: key });
    if (record.bodyDigest !== bodyDigest) {
      logger?.warn({ event }, "A webhook reused the identifier of another message and was ignored");
      return { duplicate: true };
    }
    if (["processed", "ignored"].includes(record.status)) return { duplicate: true };
  }
  await processWebhook(record._id, provider, logger, config);
  return { duplicate: false };
}

/** Processes one stored event. It never throws for a failure of the processing: the job tries again. */
export async function processWebhook(recordId, provider, logger, config) {
  const record = await WebhookEvent.findOneAndUpdate({ _id: recordId, status: { $in: ["received", "failed"] } },
    { $inc: { attempts: 1 }, $set: { availableAt: new Date(Date.now() + 60_000) } }, { returnDocument: "after" }).lean();
  if (!record) return;
  const finish = (status, lastError) => WebhookEvent.updateOne({ _id: recordId }, { $set: { status, processedAt: new Date(), ...(lastError && { lastError }) }, $unset: { availableAt: 1 } });
  const later = (lastError) => record.attempts >= retries ? finish("ignored", lastError)
    : WebhookEvent.updateOne({ _id: recordId }, { $set: { status: "failed", lastError, availableAt: new Date(Date.now() + 60_000 * 2 ** (record.attempts - 1)) } });
  try {
    const context = { source: "webhook" };
    let result;
    if (record.payment) result = await applyPayment(record.payment, context, provider);
    else if (record.refund) result = await applyRefund(record.refund, context, provider);
    else if (record.providerSubscriptionId && config) result = await reconcileByProvider(record.providerSubscriptionId, config, provider);
    else return finish("ignored", "UNHANDLED_EVENT");
    // The order of this payment may not be stored yet, or belongs to another use of the same account.
    return result.matched ? finish("processed") : later("UNMATCHED");
  } catch (error) {
    logger?.warn({ event: record.event, errorType: error.name, code: error.code }, "Webhook processing will be retried");
    return later(String(error.code ?? error.name));
  }
}
