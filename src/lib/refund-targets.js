import { priceText } from "./money.js";

/** The charges of a payment that still have money that can be returned. */
export function refundTargets(payment) {
  const extra = payment.canReconcile ? payment.attempts.filter((attempt) => attempt.refundableMinor > 0) : [];
  return [
    ...(payment.canRefund ? [["", `Payment of the order (${priceText(payment.refundableMinor)} left)`, payment.refundableMinor]] : []),
    ...extra.map((attempt) => [attempt.id, `Extra charge ${attempt.providerPaymentId} (${priceText(attempt.refundableMinor)} left)`, attempt.refundableMinor]),
  ];
}
