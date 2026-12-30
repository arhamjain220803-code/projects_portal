/**
 * Free, offline document reading (AI_PROVIDER=local). Nothing leaves this server.
 *
 *  1. PDFs with a text layer: the exact text is read with pdf.js (no OCR errors).
 *  2. Scanned PDF pages and images: OCR with Tesseract (tesseract.js), word confidences kept.
 *  3. Fields are pulled out by the rule-based parser (parse-text.ts).
 *  4. Every value is traced back to the page and line it came from, with its confidence, so the
 *     user can confirm it at a glance. Values read with low OCR confidence are flagged, never trusted.
 */
import os from "node:os";
import path from "node:path";
import type { FieldSource, ReadFields, SourceField } from "../prefill";
import { FIELD_LABELS, normRef } from "../prefill";
import { amountsInWords, amountsOn, cleanOcrText, wordsToAmount, gstinChecksumOk, parseDate, parseDocumentText, repairGstin, type DocKind } from "./parse-text";

export class LocalReadError extends Error {}

export interface ReadWord {
  text: string;
  conf: number;
}
/** A box/column on a line: text with its horizontal extent (PDF points or image pixels). */
export interface Cell {
  text: string;
  x0: number;
  x1: number;
  /** A table border was seen just before this fragment: always start a new cell. */
  brk?: boolean;
}
export interface ReadLine {
  page: number;
  text: string;
  /** 100 for a real PDF text layer; Tesseract line confidence (0-100) for OCR. */
  conf: number;
  ocr: boolean;
  words: ReadWord[];
  /** OCR characters were corrected on this line (e.g. O->0 in an amount); the original text is kept here. */
  original?: string;
  /** Separate boxes/columns on the line. The line text joins them with " | ". */
  cells?: Cell[];
  /** Built from a label box and the value printed under it (e.g. "Invoice No.: AOUT/26-27/583"). */
  derived?: boolean;
}

/**
 * Split positioned fragments of one visual line into cells: a horizontal gap wider than
 * `cellGap` starts a new box/column, a small gap is just a space.
 */
export function toCells(frags: Cell[], h: number, cellGap: number): Cell[] {
  const cells: Cell[] = [];
  for (const f of [...frags].sort((a, b) => a.x0 - b.x0)) {
    const last = cells[cells.length - 1];
    if (last && !f.brk && f.x0 - last.x1 <= cellGap) {
      const sep = f.x0 - last.x1 > h * 0.15 && !last.text.endsWith(" ") && !f.text.startsWith(" ") ? " " : "";
      last.text += sep + f.text;
      last.x1 = Math.max(last.x1, f.x1);
    } else cells.push({ ...f });
  }
  return cells.map(({ brk: _brk, ...c }) => ({ ...c, text: c.text.replace(/\s+/g, " ").trim() })).filter((c) => c.text);
}

const BOX_LABEL = /^[^\d]{2,40}?\b(no|number|date|dated|ref(erence)?)\b\.?\s*[:#]?$/i;

/**
 * Tally-style invoices print each field as a box: the label on one line, the value under it
 * (often with other boxes beside it). Pair each label cell with the value cell directly below it
 * and add "label: value" lines, so the text rules can read them.
 */
export function boxPairs(lines: ReadLine[]): ReadLine[] {
  const out: ReadLine[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    for (const label of line.cells ?? []) {
      if (!BOX_LABEL.test(label.text)) continue;
      for (let j = i + 1; j < Math.min(lines.length, i + 4) && lines[j].page === line.page; j++) {
        const below = (lines[j].cells ?? []).find((c) => Math.min(c.x1, label.x1) - Math.max(c.x0, label.x0) > 0 || (c.x0 >= label.x0 - 4 && c.x0 <= label.x1));
        if (!below) continue;
        if (/\d/.test(below.text) && !BOX_LABEL.test(below.text)) {
          const text = `${label.text.replace(/[:#]\s*$/, "")}: ${below.text}`;
          out.push({ ...lines[j], text, words: text.split(" ").map((t) => ({ text: t, conf: lines[j].conf })), cells: undefined, derived: true });
        }
        break; // the first box below decides (another label means this box is empty)
      }
    }
  });
  return out;
}

const OCR_DIGIT: Record<string, string> = { O: "0", o: "0", D: "0", I: "1", l: "1", "|": "1", S: "5", s: "5" };

/**
 * Fix the usual OCR mix-ups in tokens that must be numbers or GSTINs:
 *  - amount-like tokens with a stray letter ("1,18,OOO.00" -> "1,18,000.00"),
 *  - GSTINs by their fixed layout ("27AABCS1234F175" -> "27AABCS1234F1Z5").
 */
export function fixOcrWord(w: string): string {
  const core = w.replace(/^[^\w|]+|[^\w|]+$/g, "");
  if (core.length === 15 && /\d/.test(core)) {
    const g = repairGstin(core);
    if (g && g !== core.toUpperCase()) return w.replace(core, g);
  }
  // a table border read as a trailing "1" after the paise: "1,34,500.001" -> "1,34,500.00"
  const border = core.match(/^(\d{1,3}(?:,\d{2,3})+\.\d{2})1$/);
  if (border) return w.replace(core, border[1]);
  // amount/number token (optionally after Rs. / INR / ₹): digits plus digit-like letters to fix
  const num = core.replace(/^(?:rs\.?|inr|₹)/i, "");
  if (/\d/.test(num) && /^[\d,.OoDIl|Ss]+$/.test(num) && /[OoDIl|Ss]/.test(num) && (num.match(/\d/g)?.length ?? 0) >= 2) {
    return w.replace(num, [...num].map((c) => OCR_DIGIT[c] ?? c).join(""));
  }
  return w;
}

export function fixOcrLine(line: ReadLine): ReadLine {
  const words = line.words.map((w) => ({ ...w, text: fixOcrWord(w.text) }));
  const text = words.map((w) => w.text).join(" ");
  return text === line.text ? line : { ...line, words, text, original: line.text };
}

const env = (k: string) => process.env[k]?.trim() || "";
const maxPages = () => Math.max(1, Number(env("LOCAL_MAX_PAGES") || 5));
export const minConfidence = () => Math.min(100, Math.max(0, Number(env("LOCAL_MIN_CONFIDENCE") || 85)));
const nodeModule = (...p: string[]) => path.join(process.cwd(), "node_modules", ...p);
/** pdf.js wants folder paths with forward slashes and a trailing slash (also on Windows). */
const dirUrl = (p: string) => p.replace(/\\/g, "/").replace(/\/?$/, "/");

// ---------------------------------------------------------------- PDF text layer (pdf.js)

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** Group pdf.js text items into visual lines (same baseline), left to right. */
export function itemsToLines(items: TextItem[], page: number): ReadLine[] {
  const rows: Array<{ y: number; h: number; items: TextItem[] }> = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const y = it.transform[5];
    const h = Math.max(it.height || Math.abs(it.transform[3]) || 8, 1);
    const row = rows.find((r) => Math.abs(r.y - y) <= Math.max(2, Math.min(r.h, h) * 0.5));
    if (row) row.items.push(it);
    else rows.push({ y, h, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y); // PDF y grows upwards
  return rows.map((r) => {
    const cells = toCells(
      r.items.map((it) => ({ text: it.str, x0: it.transform[4], x1: it.transform[4] + it.width })),
      r.h,
      Math.max(r.h * 1.0, 6),
    );
    const text = cells.map((c) => c.text).join(" | ");
    return { page, text, conf: 100, ocr: false, words: text.split(" ").filter((w) => w !== "|").map((w) => ({ text: w, conf: 100 })), cells };
  });
}

// ---------------------------------------------------------------- OCR (Tesseract)

type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;

async function ocrWorker(): Promise<TesseractWorker> {
  const { createWorker, PSM } = await import("tesseract.js");
  try {
    const worker = await createWorker("eng", 1, {
      // Bundled language data (npm @tesseract.js-data/eng) - no download, works offline.
      langPath: env("LOCAL_OCR_LANG_PATH") || nodeModule("@tesseract.js-data", "eng", "4.0.0_best_int"),
      cachePath: path.join(os.tmpdir(), "capex-portal-tesseract"),
      gzip: true,
    });
    // PSM 6: treat the page as one block, so a label and its value stay on the same line.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: "300" });
    return worker;
  } catch (err) {
    throw new LocalReadError(`Could not start the OCR engine: ${err instanceof Error ? err.message : err}`);
  }
}

async function ocrImage(worker: TesseractWorker, image: Buffer, page: number): Promise<ReadLine[]> {
  const { data } = await worker.recognize(image, {}, { blocks: true });
  const lines: ReadLine[] = [];
  for (const block of data.blocks ?? [])
    for (const para of block.paragraphs)
      for (const line of para.lines) {
        // table borders are read as | [ ] - drop them so the boxes stay separate
        const BORDER = /^[|[\]{}=_—-]+$/;
        let pending = false;
        const raw: Array<{ text: string; confidence: number; bbox: { x0: number; x1: number }; brk: boolean }> = [];
        for (const w of line.words) {
          const t = w.text.trim();
          const lead = /^[|[\]{}]/.test(t);
          const text = t.replace(/^[|[\]{}]+|[|[\]{}]+$/g, "");
          if (!text || BORDER.test(text)) { pending = true; continue; }
          raw.push({ text, confidence: w.confidence, bbox: w.bbox, brk: pending || lead });
          pending = /[|[\]{}]$/.test(t);
        }
        if (!raw.length) continue;
        const words = raw.map((w) => ({ text: fixOcrWord(w.text.trim()), conf: Math.round(w.confidence) }));
        const h = Math.max(1, line.bbox.y1 - line.bbox.y0);
        const cells = toCells(raw.map((w, k) => ({ text: words[k].text, x0: w.bbox.x0, x1: w.bbox.x1, brk: w.brk })), h, h * 1.5);
        const text = cells.map((c) => c.text).join(" | ");
        const before = raw.map((w) => w.text.trim()).join(" ");
        const corrected = words.some((w, k) => w.text !== raw[k].text.trim());
        lines.push({ page, text, conf: Math.round(line.confidence), ocr: true, words, cells, ...(corrected ? { original: before } : {}) });
      }
  return lines;
}

// ---------------------------------------------------------------- read a file into lines

export async function extractLines(file: { data: Buffer; mimeType: string }): Promise<{ lines: ReadLine[]; ocrPages: number[]; pages: number }> {
  if (["image/png", "image/jpeg", "image/webp"].includes(file.mimeType)) {
    const worker = await ocrWorker();
    try {
      return { lines: await ocrImage(worker, file.data, 1), ocrPages: [1], pages: 1 };
    } finally {
      await worker.terminate();
    }
  }
  if (file.mimeType !== "application/pdf") throw new LocalReadError("Automatic reading supports PDF, PNG, JPEG and WEBP files only");

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(file.data),
      standardFontDataUrl: dirUrl(nodeModule("pdfjs-dist", "standard_fonts")),
      wasmUrl: dirUrl(nodeModule("pdfjs-dist", "wasm")),
      verbosity: 0,
    }).promise;
  } catch {
    throw new LocalReadError("Could not open the PDF (it may be damaged or password-protected)");
  }

  const count = Math.min(doc.numPages, maxPages());
  const lines: ReadLine[] = [];
  const scanned: number[] = [];
  try {
    for (let p = 1; p <= count; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const pageLines = itemsToLines(content.items.filter((i) => "str" in i) as unknown as TextItem[], p);
      // A page with (almost) no text layer is a scan: OCR it instead.
      if (pageLines.map((l) => l.text).join("").replace(/\s/g, "").length < 25) scanned.push(p);
      else lines.push(...pageLines);
    }
  } finally {
    await doc.cleanup();
    await doc.loadingTask.destroy();
  }

  if (scanned.length) {
    const { pdf } = await import("pdf-to-img");
    const rendered = await pdf(file.data, { scale: 300 / 72 }); // ~300 DPI for OCR
    const worker = await ocrWorker();
    try {
      for (const p of scanned) lines.push(...(await ocrImage(worker, await rendered.getPage(p), p)));
    } finally {
      await worker.terminate();
    }
    lines.sort((a, b) => a.page - b.page);
  }
  return { lines, ocrPages: scanned, pages: count };
}

// ---------------------------------------------------------------- trace each value to its source

const AMOUNT_LABELS: Partial<Record<SourceField, RegExp>> = {
  totalAmount: /total|payable/i,
  taxableAmount: /taxable|sub\s*-?\s*total|before\s*tax|basic/i,
  gstAmount: /gst|tax|cess/i,
};

function wordConf(line: ReadLine, match: (w: string) => boolean): number {
  const hits = line.words.filter((w) => match(w.text)).map((w) => w.conf);
  return hits.length ? Math.min(...hits) : line.conf;
}

function source(line: ReadLine, conf: number): FieldSource {
  return { page: line.page, line: line.text.slice(0, 160), conf, ocr: line.ocr, ...(line.original ? { corrected: true } : {}) };
}

export function locateSources(fields: ReadFields, lines: ReadLine[]): Partial<Record<SourceField, FieldSource>> {
  const out: Partial<Record<SourceField, FieldSource>> = {};
  const clean = lines.map((l) => ({ l, text: cleanOcrText(l.text).join(" ") }));

  for (const key of ["totalAmount", "taxableAmount", "gstAmount"] as const) {
    const v = fields[key];
    if (v === null) continue;
    const has = (t: string) => amountsOn(t).some((n) => Math.abs(n - v) < 0.005);
    const label = AMOUNT_LABELS[key]!;
    // first labelled line (the main invoice table comes before annexures like the e-Way Bill), else the last line with the value
    const hit = clean.find((c) => !c.l.derived && label.test(c.text) && has(c.text)) ?? [...clean].reverse().find((c) => has(c.text));
    if (hit) out[key] = source(hit.l, wordConf(hit.l, (w) => amountsOn(w).some((n) => Math.abs(n - v) < 0.005)));
    else {
      const inWords = clean.find((c) => wordsToAmount(c.text) === v); // e.g. the figure was unreadable but the words were not
      if (inWords) out[key] = source(inWords.l, inWords.l.conf);
    }
  }

  // GST added up from separate CGST / SGST / IGST / cess lines: show those lines together.
  if (fields.gstAmount !== null && !out.gstAmount) {
    const parts = [/\bcgst\b/i, /\bsgst\b|\butgst\b/i, /\bigst\b/i, /\bcess\b/i]
      .map((re) => [...clean].reverse().find((c) => re.test(c.text) && !/taxable/i.test(c.text) && amountsOn(c.text).length > 0))
      .filter((c): c is (typeof clean)[number] => !!c);
    if (parts.length) {
      out.gstAmount = {
        page: parts[0].l.page,
        line: parts.map((p) => p.l.text).join("  +  ").slice(0, 200),
        conf: Math.min(...parts.map((p) => wordConf(p.l, (w) => amountsOn(w).length > 0))),
        ocr: parts.some((p) => p.l.ocr),
        ...(parts.some((p) => p.l.original) ? { corrected: true } : {}),
      };
    }
  }

  if (fields.documentDate) {
    const hit = clean.find((c) => parseDate(c.text) === fields.documentDate);
    if (hit) out.documentDate = source(hit.l, wordConf(hit.l, (w) => /\d/.test(w)));
  }

  const byRef = (key: "documentNumber" | "referenceNumber" | "vendorGstin") => {
    const target = normRef(fields[key]);
    if (!target) return;
    const hit = clean.find((c) => normRef(c.text).includes(target));
    if (hit) out[key] = source(hit.l, wordConf(hit.l, (w) => normRef(w).length > 0 && target.includes(normRef(w))));
  };
  byRef("documentNumber");
  byRef("referenceNumber");
  byRef("vendorGstin");

  for (const key of ["vendorName", "storeName"] as const) {
    const v = fields[key]?.toLowerCase();
    if (!v) continue;
    const hit = clean.find((c) => c.text.toLowerCase().includes(v));
    const tokens = v.split(/\s+/);
    if (hit) out[key] = source(hit.l, wordConf(hit.l, (w) => tokens.includes(w.toLowerCase())));
  }
  return out;
}


/** Read the document locally and return the form fields with their sources and warnings. */
export async function readLocally(kind: DocKind, file: { data: Buffer; mimeType: string }): Promise<{ fields: ReadFields; model: string }> {
  const { lines, ocrPages, pages } = await extractLines(file);
  if (!lines.some((l) => l.text.trim())) throw new LocalReadError("No text could be read from the document. If it is a photo, try a sharper, straight-on scan.");

  const all = boxPairs(lines);
  const fields = parseDocumentText(all.map((l) => l.text).join("\n"), kind);
  const sources = locateSources(fields, all);
  const min = minConfidence();
  const warnings: string[] = [];
  if (ocrPages.length) {
    const which = file.mimeType === "application/pdf" ? `Page${ocrPages.length > 1 ? "s" : ""} ${ocrPages.join(", ")} ${ocrPages.length > 1 ? "are" : "is"} scanned, so` : "This is an image, so";
    warnings.push(`${which} values were read by OCR. OCR can confuse similar characters (0/O, 1/l, 5/S) - compare each value with the document.`);
  }
  const inWords = amountsInWords(cleanOcrText(all.map((l) => l.text).join("\n")));
  for (const [key, s] of Object.entries(sources) as Array<[SourceField, FieldSource]>) {
    if (s.ocr && s.conf < min) s.low = true;
    const wordsMatch = (key === "totalAmount" && inWords.total !== null && fields.totalAmount === inWords.total) || (key === "gstAmount" && inWords.tax !== null && fields.gstAmount === inWords.tax);
    if (s.ocr && s.conf < min && wordsMatch) warnings.push(`${FIELD_LABELS[key]} was read with low confidence (${s.conf}%) on page ${s.page}, but it matches the amount printed in words.`);
    else if (s.ocr && s.conf < min) warnings.push(`${FIELD_LABELS[key]} was read with low confidence (${s.conf}%) on page ${s.page} - check it.`);
    if (s.corrected) warnings.push(`${FIELD_LABELS[key]}: OCR mix-ups on its line were corrected (such as O/0 or Z/7) - check it against the document.`);
  }
  if (fields.vendorGstin && !gstinChecksumOk(fields.vendorGstin)) {
    warnings.push(`Vendor GSTIN ${fields.vendorGstin} fails the GSTIN check-digit test - it may be misread or mistyped on the document.`);
  }

  const ocrNote = ocrPages.length ? ` + Tesseract OCR (${ocrPages.length} page${ocrPages.length > 1 ? "s" : ""})` : "";
  const model = file.mimeType === "application/pdf" ? `pdf.js text${ocrNote} + rules` : "Tesseract OCR + rules";
  return { fields: { ...fields, sources, warnings, pagesRead: pages }, model };
}
