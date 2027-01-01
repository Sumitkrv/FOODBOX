import { PaymentJob } from "../models/index.js";

/* Books a later check. Booking it again makes it due again, with a fresh number of attempts. */
export function scheduleCheck(kind, target, { delaySeconds = 60, session } = {}) {
  return PaymentJob.updateOne({ key: `${kind}:${target}` }, {
    $set: { status: "due", attempts: 0, nextRunAt: new Date(Date.now() + delaySeconds * 1000) },
    $setOnInsert: { kind, target },
  }, { upsert: true, session });
}
