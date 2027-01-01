# Payment operations (Phase 10)

Setup, testing, and daily work. The design is in [payment architecture](50-PAYMENT-ARCHITECTURE.md).

## Turn on Razorpay Test Mode

Needs a Razorpay account. Use test mode only until the business decides to take real money.

1. In the Razorpay dashboard, switch to **Test Mode** and create API keys. Check that the key ID starts with `rzp_test_`.
2. Add to `server/.env`, never to a file that Git tracks:

   ```ini
   PAYMENTS_ONLINE_ENABLED=true
   RAZORPAY_KEY_ID=<your test mode key ID>
   RAZORPAY_KEY_SECRET=<your test mode key secret>
   RAZORPAY_WEBHOOK_SECRET=<a long random value that you choose>
   ```

3. Create the indexes once: `npm --prefix server run db:indexes`.
4. Restart the API. It does not start if a value is missing, or if a live key is used outside production.

## Webhook

Razorpay cannot reach `localhost`. Use a tunnel or a deployed test server.

In the dashboard, add a webhook for test mode:

- **URL:** `https://your-api-address/api/v1/payments/razorpay/webhook`
- **Secret:** the value of `RAZORPAY_WEBHOOK_SECRET`
- **Events:** `payment.authorized`, `payment.captured`, `payment.failed`, `order.paid`, `refund.created`, `refund.processed`, `refund.failed`

Without a webhook, payments are still found by the browser's confirmation and by reconciliation, only later.

## Test checklist with a real test account

Not yet done for FOODBOX. Do all of it before release, with the test cards and UPI IDs from Razorpay's documentation.

- [ ] A successful payment confirms the order once, and the receipt downloads.
- [ ] A failed payment can be tried again.
- [ ] Closing the window leaves the order pending.
- [ ] The webhook arrives, is accepted, and a repeat from the dashboard changes nothing.
- [ ] A full and a partial refund reach `processed`.
- [ ] The payment window opens on the deployed website without a Content Security Policy error.
- [ ] A payment on a phone, returning from a UPI app.

## Daily work

| Where | What |
| --- | --- |
| Admin → Payments | Totals, search by order or gateway ID, filters |
| **Only those that need attention** | The queue of problems |
| A payment → **Check with the gateway** | Reads the truth again. Safe to repeat |
| A payment → Refund | Amount and reason, then a confirmation |
| An order → **Record cash collected** | For delivered cash orders |

| Problem shown | Do |
| --- | --- |
| Late payment, Refund due | Refund the amount that is due |
| Charged twice | Refund the extra charge, chosen in the refund form |
| Amount does not match | Look the payment up in the Razorpay dashboard and return it there. FOODBOX cannot refund it |
| Refund result unknown | Wait, or check with the gateway. Do not create another refund |
| Automatic checks gave up | Check with the gateway |

Cash recorded by mistake cannot be edited. Record the returned money as a refund, with a note.

## Turning online payment off

Set `PAYMENTS_ONLINE_ENABLED=false` and keep the keys. Nothing new starts, and earlier payments and refunds are still checked and processed. Without the keys they stay as they are until the keys return.

## Going live

Not done, and not allowed by the current configuration outside production. It needs: the business's verified Razorpay account, live keys in the host's secret store, a live webhook, the checklist above, a published refund and cancellation policy, and tax invoice decisions from an accountant.

## Existing data

There is no data migration. Older cash orders keep the status `pending`, which is treated as not yet collected. Nothing marks an old order as paid. Run `db:indexes` once after updating.
