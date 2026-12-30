import { Prisma } from "@prisma/client";

export const Decimal = Prisma.Decimal;
export type Dec = Prisma.Decimal;

export const ZERO = new Prisma.Decimal(0);

export function dec(v: Prisma.Decimal | number | string | null | undefined): Prisma.Decimal {
  if (v === null || v === undefined || v === "") return ZERO;
  return new Prisma.Decimal(v);
}

export function sum(values: Array<Prisma.Decimal | number | string | null | undefined>): Prisma.Decimal {
  return values.reduce<Prisma.Decimal>((acc, v) => acc.plus(dec(v)), ZERO);
}

/** Serialise a Decimal for JSON / UI (2dp string). */
export function money(v: Prisma.Decimal | number | string | null | undefined): string {
  return dec(v).toFixed(2);
}

/** Format as Indian Rupees with lakh/crore grouping, e.g. ₹1,75,000.00 */
export function formatINR(v: Prisma.Decimal | number | string | null | undefined, symbol = "₹"): string {
  const n = Number(dec(v).toFixed(2));
  return symbol + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function approxEqual(a: Prisma.Decimal | number, b: Prisma.Decimal | number, tolerance = 1): boolean {
  return dec(a).minus(dec(b)).abs().lte(tolerance);
}
