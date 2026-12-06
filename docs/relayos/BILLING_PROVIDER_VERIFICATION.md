# RelayOS — Billing Provider Verification: Bachs

**Status:** Research only — no billing code exists. Verified 2026-12-06 from official sources (https://bachs.io, https://docs.bachs.io) per owner instruction. Facts below cite the official page; "not documented" means no official page read states it. Re-verify before Phase 2 (docs are undated and evolving).

## Verdict

Bachs is a real, documented payments and billing API (REST, official Node/TypeScript SDK, signed webhooks, separate sandbox) suitable for **USD card subscriptions with hosted checkout**. Three limitations must be resolved with Bachs, or accepted, before Phase 2 commits to it as the *sole* global SaaS billing provider:

1. **Subscriptions bill USD cards only** ("Subscriptions currently bill USD cards only" — `/guides/subscriptions/overview.md`). There is no recurring billing in local currencies or other payment methods yet.
2. **Usage-based billing is marketed but not documented.** The homepage advertises metering, but the docs have no usage-record API. RelayOS's own usage ledger (Phase 2) must therefore compute overages itself and bill them through invoices or one-off charges, unless Bachs documents metering.
3. **Tax is not documented.** The homepage claims VAT/GST automation, but the docs say "You remain the seller of record" and have no tax pages. Tax obligations stay with RelayOS's entity.

## Capability summary

| Area | Finding | Source |
|---|---|---|
| API | REST/JSON; `https://api.bachs.io` / sandbox `https://sandbox-api.bachs.io`; `/v1`; Bearer secret keys `sk_live_…` / `sk_sandbox_…` (scoped: 403 on missing scope); 500 req/min live, 100 sandbox | `/api-reference/api-standards.md` |
| Idempotency | `Idempotency-Key` header on POST/PATCH | `/guides/idempotency` |
| Money | Decimal strings + ISO 4217 (not minor units) | `/api-reference/api-standards.md` |
| SDK | `@bachs/sdk` v2.0.0 (Node/TS), `bachs` (PyPI), `@bachs/js` (browser overlay). Beware lookalike packages `bachs-sdk` and `bachs-io` | `/sdks/overview.md` |
| Subscriptions | Product with `billing_cycle`; **created only via checkout session** (no `POST /v1/subscriptions`); trials; plan change via PATCH with `proration_behavior` (`invoice_now` default / `next_cycle` / `none`), downgrades become credit; seats; cancel via DELETE with `cancel_at_period_end` (sent as a JSON body on DELETE, which some HTTP clients handle badly) | `/guides/subscriptions/{overview,manage,proration}.md` |
| Checkout / PCI | Hosted and overlay checkout plus a customer portal; card data never touches RelayOS | `/guides/checkout/overlay-checkout`, `/guides/customer-portal/overview` |
| Webhooks | `X-Bachs-Signature-V2: t=…,v1=…` (HMAC-SHA256 over `{timestamp}.{raw_body}`), multiple secrets with 24 h rotation overlap; 5 retries over ~80 min; endpoints disabled after 72 h of failures; at-least-once delivery, dedupe on `event.id`, no ordering guarantee | `/guides/webhooks/overview.md` |
| Events | `customer.subscription.created/updated/deleted`, `invoice.created/paid/payment_failed`, `checkout.completed/expired`, `refund.*`, `dispute.*`, … | same |
| Dunning | Retries 1, 3 and 5 days after each failure; card-update email; then cancel (default) or mark unpaid | `/guides/subscriptions/failed-payments.md` |
| Refunds / disputes | Full or partial, **one refund per payment**; card refunds in USD/NGN; dispute API and evidence endpoints | `/guides/refunds.md` |
| Sandbox | Separate URL, keys and data; documented test cards | `/integrate/sandbox.md` |
| Currencies | Collection: USD/NGN cards, NGN bank transfer, African mobile money, crypto. Balances: USD and NGN only | `/for-you/supported-currencies.md` |
| Fees | International cards 5% + 40¢ (+3¢ with 3DS) | https://bachs.io/pricing |
| Merchant eligibility | Countries and entities **not documented**; SaaS is an accepted business type | `/for-you/supported-businesses.md` |

## Inconsistencies observed

The marketing site and the docs disagree in places:
- **SDK API shape:** the homepage shows `new Bachs({key})` / `b.checkout.create(...)`, while the docs use `bachs.checkoutSessions.create`.
- **Go SDK:** advertised on the homepage, but community-only per the docs.
- **Currency counts:** the homepage claims 150+ and the FAQ 135+, while the docs list 11 fiat currencies.
- **Settlement currencies:** the homepage mentions settling to ZAR/GHS/KES, which the docs don't list.

Treat the docs as authoritative and confirm the differences with Bachs.

## Questions for Bachs before Phase 2

1. Timeline for non-USD and non-card subscription billing.
2. Is metered/usage billing available via API? If so, which endpoint?
3. Which merchant countries and entity types are supported for RelayOS's legal entity? What KYB is required?
4. Tax handling: is RelayOS the seller of record in all markets? Is "Tax Assist" available?
5. SLA, status page, uptime history and regulatory licences.
6. Webhook replay window (300 s in code samples, not in prose) and ordering guidance.

## Integration design (Phase 2, unchanged by this research)

A `BillingProvider` adapter isolates Bachs. RelayOS owns plans, entitlements, the usage ledger and the billing-event ledger. Webhooks are verified server-side (`X-Bachs-Signature-V2`, constant-time compare, timestamp window) and deduplicated by `event.id`, with state reconciled against the API. Subscriptions are created through hosted checkout only, and no card data is stored. Merchant payments (Phase 7) stay separate.
