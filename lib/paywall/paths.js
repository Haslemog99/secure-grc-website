import { GUIDE_SLUGS, isGuideSlug } from "./guides.js";

function decodeRepeated(pathname) {
  let current = pathname || "/";
  for (let i = 0; i < 3; i += 1) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

export function normalizePath(pathname) {
  let path = decodeRepeated(pathname || "/");
  path = path.replace(/\\/g, "/");
  if (!path.startsWith("/")) path = `/${path}`;
  const parts = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}

export function paidSlugFromPath(pathname) {
  const path = normalizePath(pathname).toLowerCase();
  let candidate = path.replace(/\/+$/, "") || "/";
  candidate = candidate.replace(/\/index\.html$/, "");
  const htmlMatch = candidate.match(/^\/guides\/premium\/([a-z0-9-]+)\.html$/);
  if (htmlMatch && isGuideSlug(htmlMatch[1])) return htmlMatch[1];
  const parts = candidate.split("/").filter(Boolean);
  if (parts.length === 3 && parts[0] === "guides" && parts[1] === "premium" && isGuideSlug(parts[2])) {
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

export function isPremiumPrefix(pathname) {
  const path = normalizePath(pathname).toLowerCase();
  return path === "/guides/premium" || path.startsWith("/guides/premium/");
}

export function isPaywallPath(pathname) {
  return Boolean(
    paidSlugFromPath(pathname) ||
      isRestorePage(pathname) ||
      isPrivatePath(pathname) ||
      isPremiumPrefix(pathname),
  );
}

export { GUIDE_SLUGS };
