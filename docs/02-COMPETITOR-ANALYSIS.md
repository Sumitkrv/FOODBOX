# 02. Competitor analysis

Researched on 29 December 2026. These products are functional benchmarks only. No layouts, text, images, or brand elements were copied.

## Coverage and limits

| Site | How it was read | Confidence |
| --- | --- | --- |
| Pluckk | Homepage, category, product, and FAQ pages read directly | High for groceries; no meal-kit page was opened |
| InstaMeal | Homepage and terms read directly. Ordering is in the app | Medium |
| SoloChef | Homepage read in a browser because it needs JavaScript | High for the homepage only |
| HelloFresh, EveryPlate, Blue Apron, Home Chef | Direct access refused (HTTP 403). Search summaries of their official pages used instead | Medium |
| Gousto | Redirected to a seasonal page. Search summaries of official pages used instead | Medium |

No accounts were created and no orders were placed. Onboarding steps, signed-in account pages, live order tracking, and mobile layouts were **not observed** for any competitor. Prices and terms can change.

## What each service offers

| Service | Menu and servings | Customization | Commitment | Delivery | Support and trust |
| --- | --- | --- | --- | --- | --- |
| [HelloFresh](https://www.hellofresh.com/about/how-it-works) | Weekly menu, plans for 2 to 6 people | Preferences, [add-on market](https://www.hellofresh.com/about/menus-and-plans) | Subscription; skip, pause, or [cancel](https://www.hellofresh.com/about/how-to-cancel-hellofresh-subscription) | Changes close 5 days before delivery | FAQ |
| [Gousto](https://www.gousto.co.uk/food-box/how-it-works) | 175 to 200 weekly recipes, 1 to 5 people, 2 to 5 recipes | Diet filters; [saved diet settings](https://www.gousto.co.uk/help-centre/article/how-does-my-gousto-subscription-work/4549666947729) | Weekly, fortnightly, or monthly | Chosen day; closes at noon 3 days before | Help centre |
| [Home Chef](https://www.homechef.com/customize-it) | Classic and family kits | "Customize It" protein swaps; filters for time, diet, spice | Subscription; [skip a week](https://support.homechef.com/hc/en-us/articles/360030592992-How-do-I-skip-a-delivery) | Closes Friday noon Central | Help centre, email |
| [Blue Apron](https://www.blueapron.com/menu) | 2 to 4 servings, family style up to 6 | Protein swaps, [add-ons](https://blog.blueapron.com/guides/eggs-your-way-introducing-everyday-essentials) | **No subscription needed**; optional 5% saving | From 3 days | Not observed |
| [EveryPlate](https://www.everyplate.com/about/menus-and-plans) | About 35 weekly recipes, 2, 4, or 6 people | Swap proteins, vegetables, or sides | [Skip or cancel](https://www.everyplate.com/about/how-to-cancel-everyplate-subscription) before the cutoff | Flat shipping fee | Not observed |
| [SoloChef](https://www.solochef.in/) | Six kits: solo from ₹99, squad packs for 4 to 5 from ₹199 | Size only | One-time orders | Delhi NCR; free above ₹500 | Support chat, email, track order, order history, policy pages |
| [Pluckk](https://pluckk.in/faq) | Fresh produce plus DIY kits | Pack sizes | One-time orders, membership | PIN check, next day, ₹49 fee below ₹499 | WhatsApp, chat, email; "HACCP Certified" |
| [InstaMeal](https://www.instameal.in/terms.html) | Kits, prepped vegetables, meat, seafood | Not observed | App orders | Slots 10:30 AM to 7:30 PM, 90-minute option | Phone, WhatsApp, email |

Pluckk says it does not accept cash on delivery. InstaMeal's terms mention it.

## Findings by area

| Area | What the market does | FOODBOX today | Decision |
| --- | --- | --- | --- |
| Homepage conversion | One clear action to the menu; Indian sites show delivery area, fee, and price early | Clear action, no price or area message | Show serviceable areas once the business confirms them (8, 16) |
| Catalogue | Filters for diet, time, and size | Category, diet, time, spice, price, rating | Keep |
| Product page | Cook time, servings, storage, shelf life, nutrition | No shelf life or storage advice | Add both (4) |
| Servings | Fixed sizes | Stocked sizes per kit | Keep fixed sizes, because stock can be counted |
| Ingredient changes | Swaps from an approved list | Paid add-ons | Approved swaps only (5) |
| Weekly menu | Central to subscriptions | None | Build with subscriptions (11) |
| Build a box | Pick a number of meals | Free-form cart | Build with subscriptions (11) |
| Subscription | Easy skip, pause, cancel with a visible cutoff | Data model only | Self-service with a clear cutoff (11) |
| Delivery | PIN check before ordering, slots, free-delivery threshold | PIN check, day and window, free-delivery amount (since Phase 8) | Real areas from the business |
| Payments | UPI and cards are standard in India | Cash on delivery only | Razorpay test mode (10) |
| Account | Mobile OTP is used in India | Email and password | Consider OTP after launch |
| Tracking | Status page | Real status timeline | Keep. No GPS without a real source |
| Promotions | First-order offers, coupons, referrals | Coupon engine | Add referrals only if the business approves |
| Support | WhatsApp, chat, email | None confirmed | Confirm contact details now; tickets later (15) |
| Trust | Certifications and refund terms | None confirmed | Display the FSSAI licence number once supplied (18) |

## Delivery and checkout patterns (Phase 8)

No site was visited again for Phase 8. These patterns come from the research above and general knowledge of how such checkouts work, so they were **not observed** on the competitors.

| Pattern | What FOODBOX does |
| --- | --- |
| Ask for the PIN code early (Indian grocery services) | PIN check in the header, product page, cart, and checkout |
| Pick a day, then a window; show what is full (slot-based delivery) | Day first, then windows with their closing time. Nothing preselected |
| Show fee and free-delivery amount before the last step | In the PIN answer and the review |
| Keep the basket while the address or slot changes | Cart, address, and date are kept after every problem |

## What this means for FOODBOX

1. **One-time orders come first.** The Indian services seen here sell without a subscription, and Blue Apron now does too. Subscriptions should be an option, not a gate.
2. **Tell customers about delivery early.** A PIN check on the homepage and product page is the largest gap compared with Indian services.
3. **UPI matters for launch.** Cash on delivery alone limits conversion and adds collection risk.
4. **Size choices should be real stock.** SoloChef's solo and squad packs match the per-SKU stock model already in FOODBOX.

Points 1 to 3 are recommendations drawn from this small sample. They have not been tested with FOODBOX customers.
