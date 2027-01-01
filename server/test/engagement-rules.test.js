import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { parseEnv } from "../src/config/env.js";
import {
  CommunicationConsent, HelpArticle, PushSubscription, Review, SupportAttachment, TicketEvent, TicketMessage,
} from "../src/models/index.js";
import { validatePushEndpoint } from "../src/services/notifications.js";
import { computeRatingSummary } from "../src/services/reviews.js";
import { assertTicketTransition, defaultPriorityForCategory } from "../src/services/support.js";
import { helpArticleCreateBody, reviewCreateBody, ticketCreateBody } from "../src/validators/engagement.js";

test("Phase 15 environment settings default safely and require VAPID keys when push is enabled", () => {
  const config = parseEnv({ NODE_ENV: "test", LOG_LEVEL: "silent" });
  assert.equal(config.engagement.reviewsEnabled, true);
  assert.equal(config.engagement.notificationsEmailEnabled, false);
  assert.equal(config.engagement.notificationsPushEnabled, false);
  assert.equal(config.engagement.supportAttachmentsEnabled, false);
  assert.equal(config.engagement.supportAttachmentMaxBytes, 5_242_880);
  assert.throws(() => parseEnv({ NODE_ENV: "test", NOTIFICATIONS_PUSH_ENABLED: "true" }), /VAPID_PUBLIC_KEY/);
});

test("rating summary computes exact distribution and returns null average when empty", () => {
  assert.deepEqual(computeRatingSummary([]), {
    count: 0, sum: 0, average: null,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    percentages: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  });
  const summary = computeRatingSummary([5, 4, 4, 2]);
  assert.equal(summary.count, 4);
  assert.equal(summary.sum, 15);
  assert.equal(summary.average, 3.75);
  assert.deepEqual(summary.distribution, { 1: 0, 2: 1, 3: 0, 4: 2, 5: 1 });
  assert.deepEqual(summary.percentages, { 1: 0, 2: 25, 3: 0, 4: 50, 5: 25 });
});

test("push endpoint validator enforces HTTPS and blocks SSRF/private targets", () => {
  assert.equal(validatePushEndpoint("https://fcm.googleapis.com/fcm/send/abc123"), "https://fcm.googleapis.com/fcm/send/abc123");
  for (const unsafe of [
    "http://fcm.googleapis.com/send/abc",
    "https://localhost/push",
    "https://127.0.0.1/push",
    "https://10.0.0.1/push",
    "https://169.254.169.254/latest/meta-data",
    "https://192.168.1.10/push",
    "https://172.16.0.5/push",
    "https://metadata.google.internal/computeMetadata",
    "not-a-url",
  ]) {
    assert.throws(() => validatePushEndpoint(unsafe), { code: "UNSAFE_PUSH_ENDPOINT" }, unsafe);
  }
});

test("support ticket state machine enforces allowed transitions and quality escalation", () => {
  assert.doesNotThrow(() => assertTicketTransition("OPEN", "IN_PROGRESS"));
  assert.doesNotThrow(() => assertTicketTransition("RESOLVED", "REOPENED"));
  assert.doesNotThrow(() => assertTicketTransition("CLOSED", "REOPENED"));
  assert.throws(() => assertTicketTransition("OPEN", "REOPENED"), { code: "INVALID_TICKET_TRANSITION" });
  assert.throws(() => assertTicketTransition("CLOSED", "RESOLVED"), { code: "INVALID_TICKET_TRANSITION" });
  assert.equal(defaultPriorityForCategory("product_quality"), "high");
  assert.equal(defaultPriorityForCategory("other"), "medium");
});

test("Phase 15 validators reject malformed payloads strictly", () => {
  assert.equal(reviewCreateBody.safeParse({
    orderNumber: "FBX-1234", orderItemId: "bad", rating: 6, body: "hi",
  }).success, false);
  assert.equal(ticketCreateBody.safeParse({
    subject: "Help", category: "order_issue", body: "My box arrived missing paneer.",
  }).success, true);
  assert.equal(helpArticleCreateBody.safeParse({
    title: "Bad Slug", slug: "NOT VALID!", category: "delivery", body: "Valid long body text here.",
  }).success, false);
});

test("Phase 15 models enforce privacy defaults, hidden secrets, and append-only history", async () => {
  assert.equal(PushSubscription.schema.path("p256dh").options.select, false);
  assert.equal(PushSubscription.schema.path("auth").options.select, false);
  assert.equal(SupportAttachment.schema.path("data").options.select, false);

  const consent = new CommunicationConsent({ user: new Types.ObjectId() });
  assert.equal(consent.pushNotifications, false);
  assert.equal(consent.marketingEmail, false);

  const review = new Review({
    user: new Types.ObjectId(), mealKit: new Types.ObjectId(), order: new Types.ObjectId(),
    orderItemId: new Types.ObjectId(), rating: 5, body: "Fresh ingredients and clear steps.", status: "hidden",
  });
  await review.validate();

  const note = new TicketMessage({
    ticket: new Types.ObjectId(), author: new Types.ObjectId(), authorRole: "STAFF", internal: true, body: "Internal check only.",
  });
  await note.validate();

  const article = new HelpArticle({
    title: "Ordering", slug: "ordering-guide", category: "meal_kit_ordering", body: "How ordering works in FOODBOX.",
  });
  await article.validate();

  await assert.rejects(async () => TicketEvent.updateOne({}, {}), /cannot be changed or deleted/i);
});
