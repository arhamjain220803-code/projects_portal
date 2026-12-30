import "server-only";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import type { Column } from "@/services/reports";

type Row = Record<string, unknown>;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s) && typeof v === "string") s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: Column[], rows: Row[]): string {
  const lines = [columns.map((c) => csvCell(c.header)).join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c.key])).join(","));
  return "﻿" + lines.join("\r\n"); // BOM so Excel opens UTF-8 correctly
}

export async function toXlsx(sheets: Array<{ name: string; columns: Column[]; rows: Row[]; note?: string }>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "CAPEX Portal";
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    ws.columns = s.columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: Math.max(12, Math.min(40, c.header.length + 4)),
      style: c.type === "money" ? { numFmt: "#,##,##0.00" } : {},
    }));
    ws.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F449C" } };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    for (const r of s.rows) {
      const out: Row = {};
      for (const c of s.columns) {
        const v = r[c.key];
        out[c.key] = c.type === "date" && typeof v === "string" && v ? new Date(v + "T00:00:00Z") : v;
      }
      ws.addRow(out);
    }
    s.columns.forEach((c, i) => {
      if (c.type === "date") ws.getColumn(i + 1).numFmt = "dd-mmm-yyyy";
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: s.columns.length } };
    if (s.note) {
      ws.addRow([]);
      ws.addRow([s.note]).font = { italic: true, color: { argb: "FF666666" } };
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const inr = (n: unknown) =>
  n === null || n === undefined || n === "" ? "-" : "Rs. " + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Landscape A4 summary report (project-level). Uses "Rs." since core PDF fonts lack ₹. */
export function projectSummaryPdf(opts: { title: string; subtitle: string; kpis: Array<[string, string]>; columns: Column[]; rows: Row[] }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(16).font("Helvetica-Bold").text(opts.title);
    doc.fontSize(9).font("Helvetica").fillColor("#555").text(opts.subtitle).fillColor("#000");
    doc.moveDown(0.8);

    // KPI strip
    const kpiW = (doc.page.width - 72) / Math.max(1, opts.kpis.length);
    const y0 = doc.y;
    opts.kpis.forEach(([k, v], i) => {
      const x = 36 + i * kpiW;
      doc.rect(x + 2, y0, kpiW - 4, 40).fillAndStroke("#eef4ff", "#c7d6f7");
      doc.fillColor("#555").fontSize(7).text(k, x + 8, y0 + 6, { width: kpiW - 16 });
      doc.fillColor("#14284f").fontSize(10).font("Helvetica-Bold").text(v, x + 8, y0 + 20, { width: kpiW - 16 });
      doc.font("Helvetica").fillColor("#000");
    });
    doc.y = y0 + 54;

    // Table
    const cols = opts.columns;
    const tableW = doc.page.width - 72;
    const widths = cols.map((c) => (c.type === "money" ? 1.1 : c.key === "projectName" ? 1.6 : 1));
    const total = widths.reduce((a, b) => a + b, 0);
    const colW = widths.map((w) => (w / total) * tableW);

    const drawRow = (cells: string[], header = false) => {
      const h = 18;
      if (doc.y + h > doc.page.height - 36) doc.addPage();
      const y = doc.y;
      if (header) doc.rect(36, y, tableW, h).fill("#1f449c");
      let x = 36;
      cells.forEach((cell, i) => {
        doc.fillColor(header ? "#fff" : "#000").font(header ? "Helvetica-Bold" : "Helvetica").fontSize(7);
        doc.text(cell, x + 3, y + 5, { width: colW[i] - 6, height: h - 4, ellipsis: true, align: cols[i].type === "money" ? "right" : "left" });
        x += colW[i];
      });
      doc.moveTo(36, y + h).lineTo(36 + tableW, y + h).strokeColor("#ddd").stroke();
      doc.y = y + h;
    };
    drawRow(cols.map((c) => c.header), true);
    for (const r of opts.rows) drawRow(cols.map((c) => (c.type === "money" ? inr(r[c.key]) : String(r[c.key] ?? ""))));

    doc.end();
  });
}
