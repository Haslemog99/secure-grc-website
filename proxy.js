import { rewrite, next } from "@vercel/functions";
import { isPaywallPath } from "./lib/paywall/paths.js";

export const config = {
  matcher: [
    "/guides/premium",
    "/guides/premium/:path*",
    "/guides/restore",
    "/guides/restore/:path*",
    "/private",
    "/private/:path*",
  ],
};

export default function proxy(request) {
  const url = new URL(request.url);
  if (!isPaywallPath(url.pathname)) return next();
  const dest = new URL("/api/paywall", url.origin);
  dest.search = url.search;
  dest.searchParams.set("path", url.pathname);
  return rewrite(dest);
}
