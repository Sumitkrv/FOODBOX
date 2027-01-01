# Reviews, Notifications, Support & Help Center (Phase 15)

Phase 15 adds verified-purchase product reviews and moderation, a durable event-driven notification inbox, SSRF-safe optional Web Push registration, threaded customer support tickets with strict internal-note separation, private evidence attachments, and a searchable published Help Center.

## Architecture

```mermaid
flowchart LR
  Order[Delivered Order] -->|eligibility check| Rev[Verified Reviews + Aggregates]
  Rev -->|moderate/reply| AdminRev[/admin/reviews]
  Domain[Domain Events] -->|idempotent eventKey| Outbox[NotificationEvent]
  Outbox --> Inbox[Notification Inbox /account/notifications]
  Outbox --> Attempts[NotificationDeliveryAttempt]
  Ticket[SupportTicket] --> Msg[TicketMessage public/internal]
  Ticket --> Att[SupportAttachment private WebP]
  Help[HelpArticle draft/published] --> PublicHelp[/help]
```

## Verified Reviews & Ratings
- **Eligibility:** Derived strictly from delivered orders owned by the authenticated customer within a 90-day window (covers single items, customized kits, and meal box lines).
- **Deduplication:** Unique compound index `{ user: 1, order: 1, mealKit: 1 }` prevents duplicate reviews per product/order even across variants or quantities.
- **Aggregation:** `computeRatingSummary` computes count, sum, average, distribution, and percentages strictly from `published` reviews. Empty review sets return `average: null`.
- **Moderation & Privacy:** States `pending`, `published`, `rejected`, `hidden`, `withdrawn`. Public responses never include order numbers, customer emails, phones, addresses, or payment details. Reports are deduplicated per `{ review, reporter }`; helpful votes are deduplicated per `{ review, user }`. Editing a review returns it to `pending` moderation. Official replies are stored separately and never modify the customer's text or rating.

## Notification System
- **Outbox & Deduplication:** `NotificationEvent` is unique by `eventKey`; `Notification` is unique by `{ user, eventKey }`; `NotificationDeliveryAttempt` is unique by `{ eventKey, user, channel }`.
- **Honest Delivery Tracking:** Statuses `QUEUED`, `ATTEMPTING`, `PROVIDER_ACCEPTED`, `FAILED`, `UNKNOWN`, `SUPPRESSED`, `EXPIRED`. SMTP acceptance is never labeled confirmed delivery.
- **Mark-All Cutoff:** Uses a server-side `createdAt <= cutoff` boundary so concurrently arriving notifications remain unread.
- **Optional Web Push:** Off by default (`NOTIFICATIONS_PUSH_ENABLED=false`). Requires both `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. `validatePushEndpoint` strictly permits HTTPS and blocks private/loopback/link-local/metadata SSRF hosts. Encryption keys (`p256dh`, `auth`) are `select: false`.
- **Consent:** Optional reminder/push preferences live in `CommunicationConsent` (default `false`).

## Support Tickets & Help Center
- **State Machine:** `OPEN`, `IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `WAITING_FOR_INTERNAL`, `RESOLVED`, `CLOSED`, `REOPENED` with append-only `TicketEvent` audit history.
- **Internal Note Privacy:** Internal staff notes (`internal: true`) are excluded from customer DB queries, API responses, and customer notifications.
- **Non-Coupled Domain Actions:** Resolving a ticket never triggers automatic refunds, order cancellations, COD changes, or stock restorations.
- **Private Evidence Attachments:** Off by default (`SUPPORT_ATTACHMENTS_ENABLED=false`). Reuses `normalizeImage` (`sharp` WebP re-encoding, magic-byte validation, 16 MP limit, EXIF stripping). Binary buffer stored with `select: false` and TTL expiry; served only as `attachment` with `X-Content-Type-Options: nosniff`.
- **Help Center:** Only `published` articles appear publicly at `/help`. Plain-text safe rendering prevents HTML/script injection.

## Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `REVIEWS_ENABLED` | `true` | Enables verified customer review submissions |
| `NOTIFICATIONS_EMAIL_ENABLED` | `false` | Queues optional transactional notification email attempts |
| `NOTIFICATIONS_PUSH_ENABLED` | `false` | Enables optional HTTPS Web Push subscriptions |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | empty | Required together when push is enabled |
| `NOTIFICATION_JOB_INTERVAL_SECONDS` | `60` | Reserved interval for external notification dispatch workers |
| `SUPPORT_ATTACHMENTS_ENABLED` | `false` | Enables private support ticket image attachments |
| `SUPPORT_ATTACHMENT_MAX_BYTES` | `5242880` | Max attachment byte size (`100000–10485760`) |

## Honest Limitations

- Replica-set MongoDB integration suites and Playwright E2E tests require `FOODBOX_TEST_MONGODB_URI`.
- Live SMTP, Web Push sender delivery, SMS, and WhatsApp providers are not configured or tested externally.
- Review photo uploads are intentionally deferred until public moderation storage is separately configured.
- Real-time notification updates currently use REST polling/navigation refreshes (no WebSocket server bundled).
