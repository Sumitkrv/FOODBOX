import { randomUUID } from "node:crypto";
import { Subscription, SubscriptionCycle, SubscriptionJob } from "../models/index.js";
import { endedSubscriptions, openCycles } from "../utils/subscription-fields.js";
import { refreshMenuStatuses } from "./menus.js";
import { ProviderError } from "./razorpay-provider.js";
import { ensureProviderSubscription, guardCharge, syncSubscription } from "./subscription-billing.js";
import { moveSubscription, recordSubscriptionEvent } from "./cycle-records.js";
import { refreshCycles } from "./subscription-cycles.js";

/*
 * The background work of subscriptions. There is one job record for each subscription, leased by one
 * worker at a time, so several servers and restarts are safe. Every step can run again. The job makes
 * deliveries, locks choices, ends what is over, and reads the gateway. It never charges anybody.
 */

const leaseMs = 120_000, attemptLimit = 8, hour = 3_600_000;

/** Finds work for subscriptions that lost their job record, such as after a restore. */
async function bookMissing(now, limit) {
  const rows = await Subscription.aggregate([
    { $match: { status: { $nin: endedSubscriptions } } },
    { $lookup: { from: SubscriptionJob.collection.name, localField: "_id", foreignField: "subscription", as: "job" } },
    { $match: { job: { $size: 0 } } }, { $limit: limit }, { $project: { _id: 1 } },
  ]);
  for (const { _id } of rows) await SubscriptionJob.updateOne({ subscription: _id }, { $setOnInsert: { subscription: _id, status: "due", nextRunAt: now } }, { upsert: true });
}

/** Everything that is due for one subscription. Returns when to look again, or null when nothing is left. */
export async function runSubscription(id, { config, provider, now = new Date() }) {
  let subscription = await Subscription.findById(id);
  if (!subscription) return null;
  const automatic = subscription.billingMode === "AUTO_RENEWAL";
  if (automatic && provider) {
    if (subscription.status === "AWAITING_AUTHORIZATION" && !subscription.provider.subscriptionId) await ensureProviderSubscription(id, provider);
    await syncSubscription(id, config, provider);
    subscription = await Subscription.findById(id);
  }
  // An authorisation that never came: the gateway lets it expire, and so does FOODBOX.
  if (subscription.status === "AWAITING_AUTHORIZATION" && subscription.provider.startAt <= now && ["created", "expired", undefined].includes(subscription.provider.status)) {
    moveSubscription(subscription, "CANCELLED");
    subscription.cancellation = { source: "system", reason: "The automatic payment was not authorised in time.", requestedAt: now, effectiveAt: now };
    await subscription.save();
    await recordSubscriptionEvent(null, subscription._id, { type: "AUTHORIZATION_EXPIRED" });
  }
  await refreshCycles(subscription, config, now);
  if (automatic && provider) await guardCharge(id, config, provider, now);

  subscription = await Subscription.findById(id);
  const open = await SubscriptionCycle.find({ subscription: id, status: { $in: openCycles } }).select("deadline").limit(40).lean();
  if (endedSubscriptions.includes(subscription.status) && !open.length) return null;
  const soon = subscription.pending || subscription.status === "AWAITING_AUTHORIZATION" ? [+now + 120_000] : [];
  const deadlines = open.map(({ deadline }) => +deadline).filter((time) => time > +now);
  return new Date(Math.min(+now + (automatic ? hour : 6 * hour), ...soon, ...deadlines));
}

async function claim(now) {
  const leaseId = randomUUID();
  return SubscriptionJob.findOneAndUpdate(
    { status: "due", nextRunAt: { $lte: now }, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: null }, { leaseUntil: { $lte: now } }] },
    { $set: { leaseId, leaseUntil: new Date(+now + leaseMs) } },
    { sort: { nextRunAt: 1, _id: 1 }, returnDocument: "after" },
  ).lean();
}

export async function runSubscriptionJobs({ config, provider, logger, limit = 20, now = new Date() }) {
  await refreshMenuStatuses(now);
  await bookMissing(now, limit);
  let done = 0;
  for (; done < limit; done += 1) {
    const job = await claim(now);
    if (!job) break;
    const mine = { _id: job._id, leaseId: job.leaseId }, release = { leaseId: 1, leaseUntil: 1 };
    try {
      const next = await runSubscription(job.subscription, { config, provider, now });
      // A request that arrived meanwhile booked the job again. Its time stands.
      await SubscriptionJob.updateOne({ ...mine, nextRunAt: job.nextRunAt }, next ? { $set: { nextRunAt: next, attempts: 0 }, $unset: { lastError: 1 } } : { $set: { status: "done" }, $unset: { lastError: 1 } });
    } catch (error) {
      const attempts = job.attempts + 1;
      // A gateway that cannot be reached is tried for much longer than a fault of our own.
      const limitOfTries = error instanceof ProviderError && error.outcome === "unknown" ? attemptLimit * 3 : attemptLimit;
      await SubscriptionJob.updateOne(mine, {
        $set: { attempts, lastError: String(error.code ?? error.name).slice(0, 80), status: attempts >= limitOfTries ? "exhausted" : "due", nextRunAt: new Date(+now + Math.min(60_000 * 2 ** attempts, 6 * hour)) },
      });
      logger?.warn({ errorType: error.name, code: error.code, attempts }, "Subscription work will be retried");
    } finally {
      await SubscriptionJob.updateOne(mine, { $unset: release });
    }
  }
  return done;
}

export function startSubscriptionJobs({ config, provider, logger, seconds }) {
  let active;
  const run = () => {
    active ??= runSubscriptionJobs({ config, provider, logger })
      .catch((error) => logger.error({ errorType: error.name }, "Subscription background work failed"))
      .finally(() => { active = undefined; });
  };
  const timer = setInterval(run, seconds * 1000).unref();
  run();
  return async () => {
    clearInterval(timer);
    await active;
  };
}
