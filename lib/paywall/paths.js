import { GUIDE_SLUGS, isGuideSlug } from "./guides.js";

function decodePath(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function normalizePath(pathname) {
  let path = decodePath(pathname || "/");
  path = path.replace(/\\/g, "/");
  if (!path.startsWith("/")) path = `/${path}`;
  return path;
}

export function paidSlugFromPath(pathname) {
  const path = normalizePath(pathname).toLowerCase();
  const trimmed = path.replace(/\/+$/, "") || "/";
  const candidate = trimmed.replace(/\/index\.html$/, "");
  const parts = candidate.split("/").filter(Boolean);
  if (
    parts.length === 3 &&
    parts[0] === "guides" &&
    parts[1] === "premium" &&
    isGuideSlug(parts[2])
  ) {
    return parts[2];
  }
  return null;
}

export function isRestorePage(pathname) {
  const path = normalizePath(pathname).toLowerCase().replace(/\/+$/, "") || "/";
  return path === "/guides/restore" || path === "/guides/restore/index.html";
}

export function isPrivatePath(pathname) {
  const path = normalizePath(pathname).toLowerCase();
  return path === "/private" || path.startsWith("/private/");
}

export function isPaywallPath(pathname) {
  return Boolean(paidSlugFromPath(pathname) || isRestorePage(pathname) || isPrivatePath(pathname));
}

export { GUIDE_SLUGS };
