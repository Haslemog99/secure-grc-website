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

Sales stay off until `PAYWALL_SALES_ENABLED=true`. The free-guide Buy form is rendered at build time from that flag, and the page does not need JavaScript to show it. Turning sales on with live Stripe mode is refused while the placeholder marker remains.

## Local checks

```bash
npm ci
npm run lint
npm test
npm run build
python3 scripts/check-seo.py
```
