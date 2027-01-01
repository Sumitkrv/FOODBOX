import { randomUUID } from "node:crypto";
import { Order, OrderEmail, OrderStatusHistory, User } from "../models/index.js";
import { accountStatus } from "../models/user.js";
import { expirePendingOrders } from "./order-lifecycle.js";

const oneMinute = 60_000;
const time = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export async function sendOrderEmails({ sendMail, appOrigin, logger, limit = 12 }) {
  if (!sendMail || !appOrigin) return;
  for (let count = 0; count < limit; count += 1) {
    const claim = randomUUID();
    const job = await OrderEmail.findOneAndUpdate({ availableAt: { $type: "date", $lte: new Date() } }, {
      $set: { claim, availableAt: new Date(Date.now() + oneMinute) }, $inc: { attempts: 1 },
    }, { sort: { availableAt: 1, _id: 1 }, returnDocument: "after" }).lean();
    if (!job) return;
    const owned = { _id: job._id, claim };
    try {
      const order = await Order.findById(job.order).select("user orderNumber history").lean();
      const customer = order && await User.findOne({ _id: order.user, status: accountStatus.active }).select("email").lean();
      if (customer) {
        const event = await OrderStatusHistory.findOne({ order: order._id, to: job.status }).sort({ sequence: 1 }).select("at").lean()
          ?? order.history.find(({ status }) => status === job.status);
        const status = job.status.replaceAll("_", " ");
        const link = new URL(`/dashboard/orders/${order.orderNumber}`, appOrigin);
        await sendMail({
          to: customer.email,
          subject: `FOODBOX order ${status} · ${order.orderNumber}`,
          text: [`Order ${order.orderNumber} was marked ${status}${event?.at ? ` on ${time.format(event.at)} IST` : ""}.`,
            "", `View your order and delivery updates: ${link.href}`].join("\n"),
        });
      }
      await OrderEmail.updateOne(owned, { $set: { sentAt: new Date() }, $unset: { availableAt: 1, claim: 1 } });
    } catch (error) {
      const delay = Math.min(60, 2 ** Math.min(job.attempts - 1, 6)) * oneMinute;
      await OrderEmail.updateOne(owned, { $set: { availableAt: new Date(Date.now() + delay) }, $unset: { claim: 1 } });
      logger.warn({ orderId: String(job.order), errorType: error.name }, "Order email will be retried");
    }
  }
}

export function startOrderJobs({ sendMail, appOrigin, logger }) {
  let active;
  function run() {
    active ??= Promise.allSettled([expirePendingOrders(logger), sendOrderEmails({ sendMail, appOrigin, logger })])
      .then((results) => {
        for (const result of results) {
          if (result.status === "rejected") logger.error({ errorType: result.reason.name }, "Order background work failed");
        }
      }).finally(() => { active = undefined; });
  }
  const timer = setInterval(run, 15_000).unref();
  run();
  return async () => {
    clearInterval(timer);
    await active;
  };
}
