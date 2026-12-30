import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new AppError(400, msg, details);
export const unauthorized = (msg = "Not signed in") => new AppError(401, msg);
export const forbidden = (msg = "You do not have permission to perform this action") => new AppError(403, msg);
export const notFound = (what = "Record") => new AppError(404, `${what} not found`);
export const conflict = (msg: string) => new AppError(409, msg);

/** Convert any thrown error into a consistent JSON API response. */
export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json({ error: err.message, details: err.details }, { status: err.status });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed: " + err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "),
        details: err.flatten(),
      },
      { status: 400 },
    );
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      const target = (err.meta?.target as string[] | string | undefined) ?? "field";
      return NextResponse.json({ error: `Duplicate value for ${String(target)} - a record with this value already exists.` }, { status: 409 });
    }
    if (err.code === "P2003") {
      return NextResponse.json({ error: "Referenced record does not exist or is still in use." }, { status: 400 });
    }
    if (err.code === "P2025") {
      return NextResponse.json({ error: "Record not found" }, { status: 404 });
    }
  }
  console.error("[api] unhandled error", err);
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}
