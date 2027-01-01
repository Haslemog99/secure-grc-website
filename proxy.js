import { rewrite, next } from "@vercel/functions";
import {
  isPremiumLookalikePath,
  premiumAliasRedirect,
} from "./lib/paywall/alias-redirects.js";
import { isPaywallPath } from "./lib/paywall/paths.js";

function aliasRedirectResponse(request, alias) {
  const url = new URL(request.url);
  const location = `${alias.location}${url.search}`;
  return new Response(null, {
    status: alias.status,
    headers: {
      Location: location,
      "Cache-Control": alias.cacheControl,
    },
  });
}

function lookalikeNotFoundResponse() {
  return new Response("Not found", {
    status: 404,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export default function proxy(request) {
  const url = new URL(request.url);
  const alias = premiumAliasRedirect(url.pathname);
  if (alias) return aliasRedirectResponse(request, alias);
  if (isPremiumLookalikePath(url.pathname)) return lookalikeNotFoundResponse();
  if (!isPaywallPath(url.pathname)) return next();
  const dest = new URL("/api/paywall", url.origin);
  dest.search = url.search;
  dest.searchParams.set("path", url.pathname);
  return rewrite(dest);
}
