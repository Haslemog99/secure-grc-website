import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import proxy from "../proxy.js";
import { GUIDE_SLUGS } from "../lib/paywall/guides.js";
import {
  cleanUrlsLocation,
  isPremiumLookalikePath,
  premiumAliasRedirect,
} from "../lib/paywall/alias-redirects.js";

const PRIVATE = /private,\s*no-store/;

function aliasPathsFor(slug) {
  return [
    `/guides/premium/${slug}.html`,
    `/guides/premium/${slug}.html/`,
    `/guides/premium/${slug}/index`,
    `/guides/premium/${slug}/index/`,
    `/guides/premium/${slug}/index.html`,
    `/guides/premium/${slug}/index.html/`,
    `/guides/premium/${slug.toUpperCase()}.html`,
    `/guides/premium/${slug.toUpperCase()}/index.html`,
  ];
}

const PREFIX_ALIASES = [
  "/guides/premium.html",
  "/guides/premium.html/",
  "/guides/premium/index",
  "/guides/premium/index/",
  "/guides/premium/index.html",
  "/guides/premium/index.html/",
];

function compileSrc(src) {
  const insensitive = src.includes("(?i");
  const normalized = src.replace(/\(\?i:([^)]+)\)/g, "($1)").replace(/\(\?i\)/g, "");
  return new RegExp(normalized, insensitive ? "i" : "");
}

function interpolate(template, match) {
  return template.replace(/\$(\d+)/g, (_, index) => match[Number(index)] || "");
}

function matchRoute(route, pathname, host) {
  if (route.has?.some((rule) => rule.type === "host" && rule.value !== host)) return null;
  const match = pathname.match(compileSrc(route.src));
  if (!match) return null;
  const headers = {};
  for (const [key, value] of Object.entries(route.headers || {})) {
    headers[key.toLowerCase()] = interpolate(value, match);
  }
  return { route, headers };
}

function applyRoutes(routes, pathname, host = "www.securegrc.io") {
  const headers = {};
  for (const route of routes) {
    const matched = matchRoute(route, pathname, host);
    if (!matched) continue;
    Object.assign(headers, matched.headers);
    if (!route.continue) {
      return {
        status: route.status || 200,
        headers,
        location: headers.location || null,
      };
    }
  }
  return { status: null, headers, location: null };
}

test("premium alias helper keeps the cleanUrls 308 Location and marks it private", () => {
  for (const slug of GUIDE_SLUGS) {
    for (const path of aliasPathsFor(slug)) {
      const alias = premiumAliasRedirect(path);
      assert.ok(alias, path);
      assert.equal(alias.status, 308, path);
      assert.equal(alias.location, cleanUrlsLocation(path), path);
      const expectedSlug = path.includes(slug.toUpperCase()) ? slug.toUpperCase() : slug;
      assert.equal(alias.location, `/guides/premium/${expectedSlug}`);
      assert.match(alias.cacheControl, PRIVATE);
    }
  }
  for (const path of PREFIX_ALIASES) {
    const alias = premiumAliasRedirect(path);
    assert.equal(alias.status, 308, path);
    assert.equal(alias.location, "/guides/premium", path);
    assert.match(alias.cacheControl, PRIVATE);
  }
  assert.equal(premiumAliasRedirect("/guides/premium/what-is-a-cbom/"), null);
  assert.equal(premiumAliasRedirect("/what-is-a-cbom.html"), null);
  assert.equal(cleanUrlsLocation("/what-is-a-cbom.html"), "/what-is-a-cbom");
  assert.equal(cleanUrlsLocation("/privacy.html"), "/privacy");
  assert.equal(cleanUrlsLocation("/index.html"), "/");
});

test("proxy alias redirects stay 308 with private, no-store and the original Location", async () => {
  for (const slug of GUIDE_SLUGS) {
    for (const path of aliasPathsFor(slug)) {
      const res = proxy(new Request(`https://www.securegrc.io${path}?utm=1`));
      assert.equal(res.status, 308, path);
      assert.equal(res.headers.get("location"), `${cleanUrlsLocation(path)}?utm=1`, path);
      assert.match(res.headers.get("cache-control"), PRIVATE, path);
      assert.equal(await res.text(), "");
    }
  }
  for (const path of PREFIX_ALIASES) {
    const res = proxy(new Request(`https://www.securegrc.io${path}`));
    assert.equal(res.status, 308, path);
    assert.equal(res.headers.get("location"), "/guides/premium", path);
    assert.match(res.headers.get("cache-control"), PRIVATE, path);
  }
});

test("premium lookalike 404s are private, no-store", async () => {
  for (const path of [
    "/GUIDES/premium/what-is-a-cbom/",
    "/guides/PREMIUM/what-is-a-cbom/",
    "/Guides/premium/what-is-a-cbom/",
    "/guides/Premium/what-is-a-cbom/",
  ]) {
    assert.equal(isPremiumLookalikePath(path), true, path);
    const res = proxy(new Request(`https://www.securegrc.io${path}`));
    assert.equal(res.status, 404, path);
    assert.match(res.headers.get("cache-control"), PRIVATE, path);
    assert.equal((await res.text()).includes("PREMIUM"), false, path);
  }
});

test("vercel.json alias routes emit private 308s and keep cleanUrls Locations", async () => {
  const vercel = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(vercel.cleanUrls, false);
  const paths = [
    ...PREFIX_ALIASES,
    ...GUIDE_SLUGS.flatMap(aliasPathsFor),
    "/GUIDES/premium/what-is-a-cbom.html",
    "/guides/PREMIUM/what-is-a-cbom/index.html",
  ];
  for (const path of paths) {
    const result = applyRoutes(vercel.routes, path);
    assert.equal(result.status, 308, path);
    assert.equal(result.location, cleanUrlsLocation(path), path);
    assert.match(result.headers["cache-control"], PRIVATE, path);
  }
  const free = applyRoutes(vercel.routes, "/what-is-a-cbom.html");
  assert.equal(free.status, 308);
  assert.equal(free.location, "/what-is-a-cbom");
  const lookalike = applyRoutes(vercel.routes, "/GUIDES/premium/what-is-a-cbom/");
  assert.match(lookalike.headers["cache-control"], PRIVATE);
});
