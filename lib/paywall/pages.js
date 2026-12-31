import { GUIDE_META, GUIDE_SLUGS, freePathFor } from "./guides.js";

const HEADER = `<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap">
    <a class="home" href="/" aria-label="SecureGRC home"><span class="brand"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 58" fill="currentColor" class="shield" aria-hidden="true"><circle cx="4" cy="4" r="3.25"/><circle cx="14" cy="4" r="3.25"/><circle cx="24" cy="4" r="3.25"/><circle cx="34" cy="4" r="3.25"/><circle cx="44" cy="4" r="3.25"/><circle cx="4" cy="14" r="3.25"/><circle cx="14" cy="14" r="3.25"/><circle cx="24" cy="14" r="3.25"/><circle cx="34" cy="14" r="3.25"/><circle cx="44" cy="14" r="3.25"/><circle cx="4" cy="24" r="3.25"/><circle cx="14" cy="24" r="3.25"/><circle cx="24" cy="24" r="3.25"/><circle cx="34" cy="24" r="3.25"/><circle cx="44" cy="24" r="3.25"/><circle cx="4" cy="34" r="3.25"/><circle cx="14" cy="34" r="3.25"/><circle cx="24" cy="34" r="3.4" fill="none" stroke="var(--dot)" stroke-width=".7"/><circle cx="24" cy="34" r="2.45" fill="var(--dot)"/><circle cx="34" cy="34" r="3.25"/><circle cx="44" cy="34" r="3.25"/><circle cx="14" cy="44" r="3.25"/><circle cx="24" cy="44" r="3.25"/><circle cx="34" cy="44" r="3.25"/><circle cx="24" cy="54" r="3.25"/></svg><span>Secure<span>GRC</span></span></span></a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="Menu"><span></span><span></span></button>
    <nav class="site-nav" id="site-nav" aria-label="Main">
      <a href="/#discovery">Discovery</a>
      <a href="/#offline">Offline mode</a>
      <a href="/#decisions">Decision views</a>
      <a href="/#timelines">Timelines</a>
      <a href="/faq/">FAQ</a>
    </nav>
    <a class="btn btn-dark btn-small" href="https://scan.securegrc.io" data-cta="header">Launch Scanner</a>
  </div>
</header>`;

const FOOTER = `<footer class="site-footer">
  <div class="wrap">
    <div class="footer-top">
      <a class="home" href="/" aria-label="SecureGRC home"><span class="brand"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 58" fill="currentColor" class="shield" aria-hidden="true"><circle cx="4" cy="4" r="3.25"/><circle cx="14" cy="4" r="3.25"/><circle cx="24" cy="4" r="3.25"/><circle cx="34" cy="4" r="3.25"/><circle cx="44" cy="4" r="3.25"/><circle cx="4" cy="14" r="3.25"/><circle cx="14" cy="14" r="3.25"/><circle cx="24" cy="14" r="3.25"/><circle cx="34" cy="14" r="3.25"/><circle cx="44" cy="14" r="3.25"/><circle cx="4" cy="24" r="3.25"/><circle cx="14" cy="24" r="3.25"/><circle cx="24" cy="24" r="3.25"/><circle cx="34" cy="24" r="3.25"/><circle cx="44" cy="24" r="3.25"/><circle cx="4" cy="34" r="3.25"/><circle cx="14" cy="34" r="3.25"/><circle cx="24" cy="34" r="3.4" fill="none" stroke="var(--dot)" stroke-width=".7"/><circle cx="24" cy="34" r="2.45" fill="var(--dot)"/><circle cx="34" cy="34" r="3.25"/><circle cx="44" cy="34" r="3.25"/><circle cx="14" cy="44" r="3.25"/><circle cx="24" cy="44" r="3.25"/><circle cx="34" cy="44" r="3.25"/><circle cx="24" cy="54" r="3.25"/></svg><span>Secure<span>GRC</span></span></span></a>
      <nav aria-label="Footer">
        <a href="https://scan.securegrc.io" data-cta="footer">Endpoint Discovery</a>
        <a href="/blog/">Blog</a>
        <a href="/glossary/">Glossary</a>
        <a href="/faq/">FAQ</a>
        <a href="/security/">Security</a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="mailto:clinton@securegrc.io">clinton@securegrc.io</a>
        <a href="https://www.linkedin.com/company/securegrc" target="_blank" rel="noopener">LinkedIn</a>
      </nav>
    </div>
    <nav class="footer-guides" aria-label="Guides">
      <span class="footer-guides-label">Guides</span>
      <a href="/quantum-safe-compliance/">Quantum-Safe Compliance</a>
      <a href="/what-is-ml-bom/">What is ML-BOM?</a>
      <a href="/iso-42001-explained/">ISO 42001 Explained</a>
      <a href="/iso-42001-vs-mitre-atlas/">ISO 42001 vs MITRE ATLAS</a>
      <a href="/guides/ncsc-pqc-migration-timeline/">NCSC PQC Timeline</a>
      <a href="/guides/what-is-a-cbom/">What is a CBOM?</a>
      <a href="/guides/cryptographic-inventory-guide/">Cryptographic Inventory</a>
      <a href="/guides/pqc-supplier-questions/">PQC Supplier Questions</a>
      <a href="/vs/">Comparisons</a>
    </nav>
    <div class="footer-meta">
      <span>© 2026 SecureGRC Ltd, London, United Kingdom</span>
      <span>Outside-in public cryptography snapshot, not a penetration test.</span>
    </div>
  </div>
</footer>`;

function layout({ title, description, canonical, robots, body, extraHead = "" }) {
  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SecureGRC.io">
<meta property="og:locale" content="en_GB">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="https://www.securegrc.io/assets/brand/og-card.png?v=2">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="https://www.securegrc.io/assets/brand/og-card.png?v=2">
<link rel="canonical" href="${canonical}">
<meta name="robots" content="${robots}">
<link rel="stylesheet" href="/assets/site.css">
<script src="/assets/site.js" defer></script>
<script src="/assets/paywall.js" defer></script>
${extraHead}
</head>
<body>
${HEADER}
<main id="main" class="page">
${body}
</main>
${FOOTER}
</body>
</html>`;
}

export function unauthorizedPage() {
  return layout({
    title: "Purchase required | SecureGRC.io",
    description: "This guide is available after a one-time purchase.",
    canonical: "https://www.securegrc.io/guides/",
    robots: "noindex, nofollow",
    body: `<div class="narrow missing"><h1>Purchase required</h1><p class="lede">This guide is available after a one-time purchase of the four-guide bundle.</p><div class="actions"><a class="btn" href="/guides/">View the guides</a><a class="text-link" href="/guides/restore/">Restore access</a></div></div>`,
  });
}

export function teaserPage(slug, { priceLabel, csrf, unavailable }) {
  const meta = GUIDE_META[slug];
  const buy = unavailable
    ? `<p class="lede">Purchasing is temporarily unavailable. Please try again later.</p>`
    : `<form method="post" action="/api/checkout" class="paywall-form">
        <input type="hidden" name="csrf" value="${csrf}">
        <input type="hidden" name="guide" value="${slug}">
        <button class="btn" type="submit">Buy the four-guide bundle</button>
      </form>`;
  return layout({
    title: meta.title,
    description: meta.description,
    canonical: `https://www.securegrc.io${freePathFor(slug)}`,
    robots: "index, follow",
    body: `<div class="wrap article">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/guides/">Guides</a> / <span>${meta.title}</span></nav>
      <header class="page-hero">
        <p class="kicker">Paid guide</p>
        <h1>${meta.title}</h1>
        <p class="subtitle">${meta.description}</p>
      </header>
      <p>One payment unlocks all four post-quantum guides. Card details are entered on Stripe Checkout.</p>
      <p class="paywall-price">Price: <strong data-price>${priceLabel || "shown at checkout"}</strong></p>
      ${buy}
      <p><a href="/guides/restore/">Already bought? Restore access</a></p>
    </div>`,
  });
}

export function guidesIndexPage({ priceLabel, csrf, unavailable }) {
  const cards = GUIDE_SLUGS.map((slug) => {
    const meta = GUIDE_META[slug];
    return `<a class="hub-card" href="${freePathFor(slug)}"><h3>${meta.title}</h3><p>${meta.short}</p></a>`;
  }).join("");
  const buy = unavailable
    ? `<p class="lede">Purchasing is temporarily unavailable. Please try again later.</p>`
    : `<form method="post" action="/api/checkout" class="paywall-form">
        <input type="hidden" name="csrf" value="${csrf}">
        <button class="btn" type="submit">Buy the four-guide bundle</button>
      </form>`;
  return layout({
    title: "Post-quantum guides | SecureGRC.io",
    description: "Four paid guides on the NCSC PQC timeline, CBOMs, cryptographic inventories and supplier questions.",
    canonical: "https://www.securegrc.io/guides/",
    robots: "index, follow",
    body: `<div class="wrap article">
      <header class="page-hero">
        <p class="kicker">Guides</p>
        <h1>Post-quantum guides</h1>
        <p class="subtitle">One payment unlocks all four guides. Card details stay on Stripe Checkout.</p>
      </header>
      <div class="hub-grid">${cards}</div>
      <p class="paywall-price">Price: <strong data-price>${priceLabel || "shown at checkout"}</strong></p>
      ${buy}
      <p><a href="/guides/restore/">Already bought? Restore access</a></p>
    </div>`,
  });
}

export function restorePage({ csrf, message, unavailable }) {
  const form = unavailable
    ? `<p class="lede">${message || "Access restore is temporarily unavailable because email sending is not configured."}</p>`
    : `<form method="post" action="/api/restore" class="paywall-form">
        <input type="hidden" name="csrf" value="${csrf}">
        <label for="email">Email used at checkout</label>
        <input id="email" name="email" type="email" autocomplete="email" required maxlength="254">
        <button class="btn" type="submit">Email me a restore link</button>
      </form>
      ${message ? `<p class="lede">${message}</p>` : ""}`;
  return layout({
    title: "Restore guide access | SecureGRC.io",
    description: "Restore access to the paid post-quantum guides on a new device.",
    canonical: "https://www.securegrc.io/guides/restore/",
    robots: "noindex, nofollow",
    body: `<div class="narrow prose"><h1>Restore access</h1><p>Enter the email used at checkout. If that email has a purchase, we will send a single-use link. Submitting this form does not unlock the guides.</p>${form}</div>`,
  });
}

export function restoreConfirmPage({ csrf, token }) {
  return layout({
    title: "Confirm restore | SecureGRC.io",
    description: "Confirm restore of paid guide access.",
    canonical: "https://www.securegrc.io/guides/restore/",
    robots: "noindex, nofollow",
    body: `<div class="narrow prose"><h1>Confirm restore</h1><p>Press the button to restore access on this device. The link can be used once.</p>
      <form method="post" action="/api/restore/verify" class="paywall-form">
        <input type="hidden" name="csrf" value="${csrf}">
        <input type="hidden" name="token" value="${token}">
        <button class="btn" type="submit">Restore access</button>
      </form></div>`,
  });
}

export function genericRestoreResult(message) {
  return layout({
    title: "Restore guide access | SecureGRC.io",
    description: "Restore access to the paid post-quantum guides on a new device.",
    canonical: "https://www.securegrc.io/guides/restore/",
    robots: "noindex, nofollow",
    body: `<div class="narrow prose"><h1>Restore access</h1><p>${message}</p><p><a href="/guides/">Back to the guides</a></p></div>`,
  });
}
