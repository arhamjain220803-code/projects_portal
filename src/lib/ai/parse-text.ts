/**
 * Rule-based field extraction from OCR text (DeepSeek-OCR 2 markdown/HTML output) of Indian
 * PI / PO / GST tax-invoice documents. Pure functions - unit tested in tests/unit/parse-text.test.ts.
 *
 * This is deliberately conservative: a field that cannot be found with reasonable confidence is
 * returned as null so the user types it, rather than a guessed value being pre-filled.
 */
import type { ReadFields } from "../prefill";

export type DocKind = "PI" | "PO" | "INVOICE";

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** Turn OCR output (markdown, HTML tables, grounding tags) into plain lines. */
export function cleanOcrText(raw: string): string[] {
  const text = raw
    .replace(/<\|ref\|>.*?<\|\/ref\|>/g, "") // layout label (title, text, table...), not content
    .replace(/<\|det\|>.*?<\|\/det\|>/g, "")
    .replace(/<\|[^|]*\|>/g, "")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<\/tr>|<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\*\*|__|^#+\s*/gm, "");
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s*\|\s*/g, " | ").replace(/[ \t]+/g, " ").replace(/^\s*\|\s*|\s*\|\s*$/g, "").trim())
    .filter((l) => l.length > 0 && !/^[-| :]+$/.test(l)); // drop markdown table separators
}

// ---- amounts

const AMOUNT_RE = /(?<![\w.,/])(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+\.\d{1,2}|\d{3,})(?![\w%/]|\.\d)/gi;

export function parseAmount(s: string): number | null {
  const n = Number(s.replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : null;
}

export function amountsOn(line: string): number[] {
  const out: number[] = [];
  for (const m of line.matchAll(AMOUNT_RE)) {
    const n = parseAmount(m[1]);
    if (n !== null) out.push(n);
  }
  return out;
}

/**
 * Amounts that belong to the label at the start of `after`: the run of amounts after it, stopping
 * at the next text label ("Taxable Amt : 1,93,450.00 Other Amt : ..." -> [193450]).
 */
function amountsAfterLabel(after: string): number[] {
  const out: number[] = [];
  let prevEnd = -1;
  for (const m of after.matchAll(AMOUNT_RE)) {
    if (prevEnd >= 0 && /[a-z]{2,}/i.test(after.slice(prevEnd, m.index).replace(/\b(rs|inr|nos?)\b/gi, ""))) break;
    const n = parseAmount(m[1]);
    if (n !== null) out.push(n);
    prevEnd = (m.index ?? 0) + m[0].length;
  }
  return out;
}

/** Last amount on the last line matching `label` (totals sit at the bottom; the value is the right-most cell). */
function amountFor(lines: string[], label: RegExp, exclude?: RegExp): number | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!label.test(l)) continue;
    const after = l.slice(l.search(label)); // ignore numbers before the label (e.g. serial numbers)
    if (exclude?.test(after)) continue;
    let nums = amountsAfterLabel(after);
    // Value on the next line - only when the whole line is just the label (not a table header row like "Value | Rate | Tax Amount").
    const labelOnly = !/[a-z]/i.test(l.replace(label, "").replace(/\b(rs|inr)\b/gi, ""));
    if (nums.length === 0 && labelOnly && i + 1 < lines.length) nums = amountsOn(lines[i + 1]);
    if (nums.length > 0) return nums[nums.length - 1];
  }
  return null;
}

// ---- amounts in words ("INR Two Lakh Twenty Eight Thousand Two Hundred Seventy One Only")

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES: Record<string, number> = { thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, crore: 1e7, crores: 1e7 };

function wordsToInt(words: string[]): number | null {
  let total = 0;
  let cur = 0;
  let seen = false;
  for (const w of words) {
    if (w in UNITS) { cur += UNITS[w]; seen = true; }
    else if (w === "hundred") { cur = (cur || 1) * 100; seen = true; }
    else if (w in SCALES) { total += (cur || 1) * SCALES[w]; cur = 0; seen = true; }
    else if (w !== "and") return null;
  }
  return seen ? total + cur : null;
}

/** Amount written in words, e.g. "Rupees One Lakh Eighteen Thousand and Paise Fifty Only" -> 118000.5. */
export function wordsToAmount(s: string): number | null {
  const m = s.toLowerCase().match(/(?:inr|rupees?|rs\.?)\s+([a-z\s-]+?)\s*(?:only|$)/);
  if (!m) return null;
  const [rupees, paise] = m[1].replace(/-/g, " ").split(/\b(?:and\s+)?paise\b/);
  const r = wordsToInt(rupees.split(/\s+/).filter(Boolean));
  if (r === null) return null;
  const p = paise ? wordsToInt(paise.split(/\s+/).filter(Boolean)) ?? 0 : 0;
  return Math.round((r + p / 100) * 100) / 100;
}

/** Total and tax printed in words ("Amount Chargeable (in words)", "Tax Amount (in words)"). */
export function amountsInWords(lines: string[]): { total: number | null; tax: number | null } {
  let total: number | null = null;
  let tax: number | null = null;
  lines.forEach((l, i) => {
    const v = wordsToAmount(l);
    if (v === null || v <= 0) return;
    const context = `${lines[i - 1] ?? ""} ${l}`;
    if (/tax\s*amount|\bgst\b|igst|cgst/i.test(l) || (/tax\s*amount/i.test(lines[i - 1] ?? "") && !/chargeable|total/i.test(l))) tax ??= v;
    else if (/in\s*words|chargeable|total|amount|rupees|inr/i.test(context)) total ??= v;
  });
  return { total, tax };
}

const CURRENCY_TOTAL = /^\W*total\b.*(?:₹|\brs\.?\s*\d|\binr\s*\d)/i;

/**
 * Pick taxable / GST / total so that taxable + GST = total, using the amounts printed on
 * total, tax and taxable lines. Returns null when no consistent combination exists.
 */
function reconcile(lines: string[], words: { total: number | null; tax: number | null }): { total: number; taxable: number; gst: number } | null {
  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const totals: Array<{ v: number; rank: number }> = [];
  const gsts = new Set<number>();
  const taxables = new Set<number>();
  const all = new Set<number>();
  if (words.total !== null) totals.push({ v: words.total, rank: 3 }); // total in words confirms the figure
  if (words.tax !== null) gsts.add(words.tax);
  for (const l of lines) {
    if (/in\s*words/i.test(l)) continue;
    const nums = amountsOn(l);
    if (!nums.length) continue;
    nums.forEach((v) => all.add(v));
    if (/total|payable|grand|net\s*(amount|value)|inv\.?\s*(amt|amount|value)/i.test(l)) {
      const rank = CURRENCY_TOTAL.test(l) || /grand\s*total|amount\s*payable|total\s*inv/i.test(l) ? 2 : 1;
      for (const v of nums) totals.push({ v, rank });
    }
    if (/\b[csiu]?gst\b|\btax\b|\bcess\b/i.test(l) && !/taxable/i.test(l)) nums.forEach((v) => gsts.add(v));
    if (/taxable|sub\s*-?\s*total|before\s*tax|basic/i.test(l)) nums.forEach((v) => taxables.add(v));
    if (/^\W*total\b/i.test(l)) nums.forEach((v) => taxables.add(v)); // tax summary "Total | taxable | tax"
  }
  totals.sort((a, b) => b.rank - a.rank || b.v - a.v);
  for (const t of totals)
    for (const g of [...gsts].sort((a, b) => b - a)) {
      if (g <= 0 || g >= t.v) continue;
      // taxable from a taxable/total line; for a total confirmed in words, any printed amount will do
      const x = [...taxables].find((v) => near(v + g, t.v)) ?? (t.rank === 3 ? [...all].find((v) => near(v + g, t.v)) : undefined);
      if (x !== undefined) return { total: t.v, taxable: x, gst: g };
    }
  return null;
}

const NOT_TOTAL = /before\s*tax|taxable|in\s*words|sub\s*-?\s*total|qty|quantity|total\s*(gst|tax)\b|tax\s*amount/i;

export function findTotals(lines: string[]) {
  const total =
    amountFor(lines, /grand\s*total/i, /in\s*words/i) ??
    amountFor(lines, CURRENCY_TOTAL, NOT_TOTAL) ??
    amountFor(lines, /(invoice|bill|net|order|po)\s*(total|value|amount)|total\s*inv\.?\s*(amt|amount|value)/i, NOT_TOTAL) ??
    amountFor(lines, /(total\s*(amount|value)(\s*payable)?|amount\s*payable|net\s*payable)/i, NOT_TOTAL) ??
    amountFor(lines, /^\W*total\b/i, NOT_TOTAL);

  const taxable = amountFor(lines, /taxable\s*(value|amount|amt)|total\s*taxable|sub\s*-?\s*total|(total\s*)?(amount|value)\s*before\s*tax|basic\s*(amount|value)/i, /in\s*words/i);

  let gst = amountFor(lines, /total\s*(gst|tax)(?!able)|\b[csiu]?gst\s*(amount|amt)|tax\s*(amount|amt)(?!.*before)/i, /taxable|in\s*words/i);
  if (gst === null) {
    const parts = [/\bcgst\b/i, /\bsgst\b|\butgst\b/i, /\bigst\b/i, /\bcess\b/i].map((re) => amountFor(lines, re, /taxable|in\s*words/i));
    if (parts.some((p) => p !== null)) gst = Math.round(parts.reduce<number>((a, p) => a + (p ?? 0), 0) * 100) / 100;
  }
  // Cross-check: if the three don't add up (or one is missing, or the total differs from the
  // amount in words), use the combination that does.
  const words = amountsInWords(lines);
  const consistent =
    total !== null && taxable !== null && gst !== null && Math.abs(taxable + gst - total) <= 1 && (words.total === null || Math.abs(words.total - total) <= 1);
  if (!consistent) {
    const r = reconcile(lines, words);
    if (r) return r;
  }
  return { total: total ?? words.total, taxable, gst: gst ?? words.tax };
}

// ---- dates

/** Indian convention: numeric dates are DD/MM/YYYY. Returns YYYY-MM-DD or null. */
export function parseDate(s: string): string | null {
  let d: number, m: number, y: number;
  let r = s.match(/(?<![\w/])(\d{4})-(\d{1,2})-(\d{1,2})(?![\w/])/);
  if (r) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = s.match(/(?<![\w/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![\w/.-])/))) [d, m, y] = [+r[1], +r[2], +r[3]];
  else if ((r = s.match(/(?<!\w)(\d{1,2})(?:st|nd|rd|th)?[\s-]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,.-]*(\d{4}|\d{2})(?!\w)/i)))
    [d, m, y] = [+r[1], MONTHS[r[2].toLowerCase()], +r[3]];
  else if ((r = s.match(/(?<!\w)(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s.-]*(\d{1,2})(?:st|nd|rd|th)?,?[\s-]*(\d{4})(?!\w)/i)))
    [m, d, y] = [MONTHS[r[1].toLowerCase()], +r[2], +r[3]];
  else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = new Date(iso + "T00:00:00Z");
  return dt.getUTCDate() === d ? iso : null; // rejects 31/02 etc.
}

const DATE_LABEL: Record<DocKind, RegExp> = {
  INVOICE: /(invoice|bill|inv\.?)\s*date/i,
  PO: /(p\.?\s?o\.?|order)\s*date/i,
  PI: /(p\.?\s?i\.?|p\.?\s?r\.?|indent|requisition)\s*date/i,
};

function findDate(lines: string[], kind: DocKind): string | null {
  for (const label of [DATE_LABEL[kind], /\bdate[d]?\b/i]) {
    for (let i = 0; i < lines.length; i++) {
      const pos = lines[i].search(label);
      if (pos < 0) continue;
      const found = parseDate(lines[i].slice(pos)) ?? (i + 1 < lines.length ? parseDate(lines[i + 1]) : null);
      if (found) return found;
    }
  }
  for (const l of lines) {
    const found = parseDate(l);
    if (found) return found;
  }
  return null;
}

// ---- document numbers

const NUMBER_LABEL: Record<DocKind, RegExp> = {
  INVOICE: /(?:tax\s*)?invoice\s*(?:no|number|#)\.?|\binv\.?\s*(?:no|#)\.?|(?<!way\s)\bbill\s*(?:no|number)\.?/i,
  PO: /(?:purchase\s*order|\bp\.?\s?o\.?|buyer'?s?\s*order|\border)\s*(?:no|number|#)\.?/i,
  PI: /(?:purchase\s*indent|\bindent|purchase\s*requisition|\brequisition|\bp\.?\s?i\.?|\bp\.?\s?r\.?)\s*(?:no|number|#)\.?/i,
};
const REFERENCE_OF: Record<DocKind, DocKind | null> = { INVOICE: "PO", PO: "PI", PI: null };
const ID_AFTER = /^\s*[:\-–]?\s*(?:\|\s*)?([A-Za-z0-9][A-Za-z0-9/\-_.]*[A-Za-z0-9])/;

function findNumber(lines: string[], kind: DocKind): string | null {
  const label = NUMBER_LABEL[kind];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(label);
    if (!m || m.index === undefined) continue;
    const rest = lines[i].slice(m.index + m[0].length);
    const id = rest.match(ID_AFTER)?.[1] ?? (rest.trim() === "" && i + 1 < lines.length ? lines[i + 1].match(ID_AFTER)?.[1] : undefined);
    if (id && /\d/.test(id) && !/^date$/i.test(id)) return id;
  }
  return null;
}

// ---- parties

const GSTIN_RE = /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/;
const COMPANY_RE = /\b(pvt\.?\s*ltd|private\s+limited|limited|ltd\.?|llp|enterprises|traders|industries|corporation|& ?co\b|associates|solutions|systems|electricals?|engineers|interiors|works)\b/i;
const BUYER_CONTEXT = /\b(buyer|bill(ed)?\s*to|ship(ped)?\s*to|consignee|deliver|customer|invoice\s*to)\b/i;
const VENDOR_LABEL = /^(?:supplier|vendor|seller|from|billed?\s*by|sold\s*by|party)\s*(?:name|details)?\s*[:\-–]\s*(.+)$/i;

function cleanName(s: string): string | null {
  const v = s.split(" | ")[0].replace(/^(m\/s\.?|messrs\.?)\s*/i, "").replace(/[,:;]+$/, "").trim();
  return v.length >= 3 && v.length <= 120 && /[a-z]/i.test(v) ? v : null;
}

function findVendor(lines: string[], kind: DocKind): { name: string | null; gstin: string | null } {
  let idx = -1;
  let name: string | null = null;
  for (let i = 0; i < lines.length && !name; i++) {
    const m = lines[i].match(VENDOR_LABEL);
    if (m) {
      name = cleanName(m[1]);
      idx = i;
    } else if (/^(?:to|vendor|supplier)\s*[:\-–]?$/i.test(lines[i]) && i + 1 < lines.length) {
      name = cleanName(lines[i + 1]);
      idx = i + 1;
    }
  }
  if (!name && kind === "INVOICE") {
    // The supplier's name is normally the first company name at the top of a tax invoice.
    for (let i = 0; i < Math.min(lines.length, 15); i++) {
      if (COMPANY_RE.test(lines[i]) && !BUYER_CONTEXT.test(lines[i]) && !/tax\s*invoice/i.test(lines[i])) {
        name = cleanName(lines[i]);
        idx = i;
        if (name) break;
      }
    }
  }
  let gstin: string | null = null;
  if (idx >= 0) for (let i = idx; i < Math.min(lines.length, idx + 6) && !gstin; i++) gstin = lines[i].match(GSTIN_RE)?.[0] ?? null;
  if (!gstin && kind === "INVOICE") gstin = lines.map((l) => (BUYER_CONTEXT.test(l) ? null : l.match(GSTIN_RE)?.[0])).find(Boolean) ?? null;
  return { name, gstin };
}

function findStore(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/(?:ship\s*to|deliver(?:y)?\s*(?:to|at|address|location)|site\s*(?:name|address)?|store\s*(?:name)?)\s*[:\-–]\s*(.*)$/i);
    if (m) return cleanName(m[1] || lines[i + 1] || "");
  }
  return null;
}

/** Extract pre-fill fields from OCR text. */
export function parseDocumentText(raw: string, kind: DocKind): ReadFields {
  const lines = cleanOcrText(raw);
  const { total, taxable, gst } = findTotals(lines);
  const vendor = findVendor(lines, kind);
  const ref = REFERENCE_OF[kind];
  return {
    documentNumber: findNumber(lines, kind),
    documentDate: findDate(lines, kind),
    vendorName: vendor.name,
    vendorGstin: vendor.gstin,
    referenceNumber: ref ? findNumber(lines, ref) : null,
    storeName: findStore(lines),
    taxableAmount: taxable,
    gstAmount: gst,
    totalAmount: total,
    description: null,
    lineItems: [],
  };
}

// ---- GSTIN validation and OCR repair

const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** True when the GSTIN's last character matches its check digit (mod-36 checksum). */
export function gstinChecksumOk(gstin: string): boolean {
  const g = gstin.toUpperCase();
  if (!/^[0-9A-Z]{15}$/.test(g)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GST_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === g[14];
}

const TO_DIGIT: Record<string, string> = { O: "0", D: "0", Q: "0", I: "1", L: "1", "|": "1", Z: "2", S: "5", B: "8", G: "6" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G" };

/**
 * Fix OCR digit/letter mix-ups in a 15-character GSTIN using its fixed layout:
 * 2 digits (state) + 5 letters + 4 digits + 1 letter (PAN) + 1 entity char + "Z" + 1 check char.
 * Returns null if the token cannot be a GSTIN.
 */
export function repairGstin(token: string): string | null {
  const t = token.toUpperCase();
  if (t.length !== 15 || !/^[0-9A-Z|]+$/.test(t)) return null;
  const out = [...t].map((c, i) => {
    if (i < 2 || (i >= 7 && i <= 10)) return TO_DIGIT[c] ?? c;
    if ((i >= 2 && i <= 6) || i === 11) return TO_LETTER[c] ?? c;
    if (i === 13) return /[Z27]/.test(c) ? "Z" : c;
    return c === "|" ? "1" : c;
  });
  const fixed = out.join("");
  return /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(fixed) ? fixed : null;
}
