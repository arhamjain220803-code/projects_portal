const LEGAL_WORDS = new Set(["private", "pvt", "limited", "ltd", "llp", "inc", "incorporated", "co", "company", "corp", "corporation", "the", "and", "ms"]);

/** Normalise a vendor name for duplicate detection and matching ("M/s ABC Pvt. Ltd." → "abc"). */
export function normalizeVendor(name: string): string {
  return name
    .toLowerCase()
    .replace(/m\/s\.?/g, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !LEGAL_WORDS.has(w))
    .join(" ");
}
