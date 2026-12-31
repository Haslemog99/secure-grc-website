export const GUIDE_SLUGS = [
  "ncsc-pqc-migration-timeline",
  "what-is-a-cbom",
  "cryptographic-inventory-guide",
  "pqc-supplier-questions",
];

export const GUIDE_META = {
  "ncsc-pqc-migration-timeline": {
    title: "NCSC PQC Migration Timeline: 2028, 2031 and 2035",
    description:
      "The NCSC post-quantum migration timeline explained: 2028 discovery and planning, 2031 highest-priority migration, and 2035 completion.",
    short: "UK milestones for 2028, 2031 and 2035.",
  },
  "what-is-a-cbom": {
    title: "What Is a CBOM? Cryptography Bill of Materials",
    description:
      "What a Cryptography Bill of Materials is in CycloneDX, why it matters for PQC migration, and how it relates to SBOM and ML-BOM.",
    short: "Cryptography Bill of Materials in CycloneDX.",
  },
  "cryptographic-inventory-guide": {
    title: "Cryptographic Inventory Guide for PQC Migration",
    description:
      "How to start a cryptographic inventory: scope, outside-in checks, internal systems, suppliers, prioritisation and CycloneDX CBOM.",
    short: "How to start discovery across endpoints, systems and suppliers.",
  },
  "pqc-supplier-questions": {
    title: "PQC Supplier Questions for Cloud and Vendors",
    description:
      "Post-quantum questions to ask suppliers and cloud providers: roadmaps, hybrid TLS, CBOM, crypto-agility, HSMs and contracts.",
    short: "Questions to ask suppliers and cloud providers.",
  },
};

export const PAID_SCOPE = "guides:all";
export const COOKIE_NAME = "__Host-securegrc_guides";
export const CSRF_COOKIE = "__Host-securegrc_csrf";
export const BINDING_COOKIE = "__Host-securegrc_checkout";

export function isGuideSlug(value) {
  return GUIDE_SLUGS.includes(value);
}

export function paidPathFor(slug) {
  return `/guides/premium/${slug}/`;
}

export function freePathFor(slug) {
  return `/${slug}/`;
}
