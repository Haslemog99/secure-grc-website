# SecureGRC marketing site

Static marketing pages plus a server-side Stripe paywall for four premium guide editions.

## Free and premium routes

The existing guides stay free and public:

- `/ncsc-pqc-migration-timeline/`
- `/what-is-a-cbom/`
- `/cryptographic-inventory-guide/`
- `/pqc-supplier-questions/`

Premium editions are gated at `/guides/premium/<slug>/`.

`private/premium/<slug>.html` currently holds placeholders only. Do not commit real premium content while this repository is public. `PAYWALL_CONTENT_SOURCE=bundled` is refused unless `PAYWALL_REPO_PRIVATE_CONFIRMED=true`. The alternative is `blob`.

Sales stay off until `PAYWALL_SALES_ENABLED=true`. The free-guide Buy form is rendered at build time from that flag, and the page does not need JavaScript to show or submit it. Checkout accepts a strict Origin or Referer check; a filled CSRF field is verified when JavaScript supplied one. Turning sales on with live Stripe mode is refused while the placeholder marker remains. Checkout also refuses to start unless Resend is configured.

If a gated page cannot re-check Stripe and the refund cache has expired, access continues only when the last successful Stripe check for that session is within `PAYWALL_STRIPE_GRACE_HOURS` (default 24, capped at 72). After that the page returns 503. A recorded revocation always denies access. Restore checks the price, amount and currency recorded at redemption. If no redemption record exists, the session price must be the current `STRIPE_PRICE_ID` or one of the comma-separated IDs in `PAYWALL_ALLOWED_PRICE_IDS`.

## Local checks

```bash
npm ci
npm run lint
npm test
npm run build
python3 scripts/check-seo.py
```
