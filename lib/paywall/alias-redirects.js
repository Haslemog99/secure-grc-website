const INDEX_ALIAS = /^\/(?:(.+)\/)?index(?:\.html)?\/?$/;
const HTML_ALIAS = /^\/(.*)\.html\/?$/;

export const PRIVATE_NO_STORE = "private, no-store";

export function cleanUrlsLocation(pathname) {
  const path = pathname || "/";
  const indexMatch = path.match(INDEX_ALIAS);
  if (indexMatch) return `/${indexMatch[1] || ""}`;
  const htmlMatch = path.match(HTML_ALIAS);
  if (htmlMatch) return `/${htmlMatch[1]}`;
  return null;
}

export function isPremiumRelatedPath(pathname) {
  const lower = String(pathname || "").toLowerCase();
  return (
    lower === "/guides/premium" ||
    lower.startsWith("/guides/premium/") ||
    lower.startsWith("/guides/premium.")
  );
}

export function premiumAliasRedirect(pathname) {
  const location = cleanUrlsLocation(pathname);
  if (!location) return null;
  if (!isPremiumRelatedPath(pathname) && !isPremiumRelatedPath(location)) return null;
  return {
    status: 308,
    location,
    cacheControl: PRIVATE_NO_STORE,
  };
}

export function isCanonicalPremiumPath(pathname) {
  const path = String(pathname || "");
  return path === "/guides/premium" || path.startsWith("/guides/premium/") || path.startsWith("/guides/premium.");
}

export function isPremiumLookalikePath(pathname) {
  return isPremiumRelatedPath(pathname) && !isCanonicalPremiumPath(pathname);
}
