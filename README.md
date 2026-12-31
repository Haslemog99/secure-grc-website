# SecureGRC marketing site

Static marketing pages plus a server-side Stripe paywall for four premium guide editions.

## Free and premium routes

The existing guides stay free and public:

- `/ncsc-pqc-migration-timeline/`
- `/what-is-a-cbom/`
- `/cryptographic-inventory-guide/`
- `/pqc-supplier-questions/`

Premium editions are gated at:

- `/guides/premium/ncsc-pqc-migration-timeline/`
- `/guides/premium/what-is-a-cbom/`
- `/guides/premium/cryptographic-inventory-guide/`
- `/guides/premium/pqc-supplier-questions/`

Unauthenticated requests to those premium URLs return 401 and no premium body. Content is loaded only inside a Vercel Function from `private/premium/<slug>.html` (`PAYWALL_CONTENT_SOURCE=bundled`, the default) or from private Vercel Blob (`blob`). The current files are clearly marked content slots for a later expanded edition. A new edition can be dropped in by replacing those per-slug files.

The founder is making this repository private. `bundled` is safe only while the repo stays private.

## Environment variables

Set these on the Vercel project `securegrcwebsite` for Production and Preview. Use test-mode Stripe values on Preview. Never commit secrets.

| Name | Scope | Default | Where to get it |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | Production, Preview | required | Stripe Dashboard → Developers → API keys. Use a restricted `rk_test_` / `rk_live_` key. |
| `STRIPE_PRICE_ID` | Production, Preview | required | Stripe Product Price ID for the £29 VAT-inclusive one-time bundle. |
| `STRIPE_WEBHOOK_SECRET` | Production, Preview | required for webhooks | Stripe webhook endpoint signing secret. |
| `PAYWALL_COOKIE_SECRET` | Production, Preview | required | `openssl rand -hex 32` |
| `PAYWALL_COOKIE_KID` | Production, Preview | `k1` | Choose a short key id. |
| `PAYWALL_COOKIE_SECRET_PREVIOUS` | Production, Preview | empty | Previous cookie secret during rotation. |
| `PAYWALL_COOKIE_KID_PREVIOUS` | Production, Preview | empty | Previous key id. |
| `PAYWALL_CSRF_SECRET` | Production, Preview | derived | Optional. `openssl rand -hex 32` |
| `PAYWALL_CONTENT_SOURCE` | Production, Preview | `bundled` | `bundled` or `blob` |
| `BLOB_READ_WRITE_TOKEN` | Production, Preview | required for `blob` | Private Vercel Blob store token. |
| `PAYWALL_CANONICAL_ORIGIN` | Production, Preview | `https://www.securegrc.io` | Canonical site origin. |
| `PAYWALL_STRIPE_LIVEMODE` | Production, Preview | `false` | `true` only in live Production. |
| `PAYWALL_ACCESS_DAYS` | Production, Preview | `365` | Access length. `0` or `lifetime` means no purchase expiry. |
| `MONGODB_URI` | Production, Preview | required | MongoDB Atlas connection string. |
| `MONGODB_DB` | Production, Preview | required | Database name, for example `securegrc_paywall`. |
| `RESEND_API_KEY` | Production, Preview | required for restore | Resend API key. |
| `PAYWALL_EMAIL_FROM` | Production, Preview | required for restore | Verified Resend From address. |

Leave Stripe Tax off. The site does not calculate VAT.

## Local checks

```bash
npm install
npm test
npm run build
python3 scripts/check-seo.py
```
