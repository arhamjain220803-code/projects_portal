/** Supabase exposes the public schema through its Data API: every table must have row-level security on. */
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";

describe("database lockdown", () => {
  it("has row-level security enabled on every table", async () => {
    const rows = await prisma.$queryRaw<Array<{ relname: string; relrowsecurity: boolean }>>`
      SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'`;
    expect(rows.length).toBeGreaterThan(15);
    expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
  });
});
