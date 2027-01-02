# Architecture — Project CAPEX & Invoice Management Portal

## 1. Overview

```
Browser (React UI, server-rendered)
        │  HTTPS (session cookie: httpOnly JWT)
        ▼
Next.js 15 app (Node runtime)
 ├─ middleware.ts ............ session gate for every page and API
 ├─ app/(portal)/* ........... pages (React Server Components read services directly)
 ├─ app/api/* ................ REST route handlers (thin: auth → RBAC → zod → service)
 ├─ services/* ............... business logic + transactions + audit (unit-testable)
 ├─ lib/matching/compare.ts .. deterministic invoice↔PO comparison (pure function)
 ├─ lib/ai/extractor.ts ...... pluggable AI extraction (Anthropic Claude | none)
 ├─ lib/outlook/graph.ts ..... Microsoft Graph client (optional, read-only)
 └─ lib/export.ts ............ CSV / Excel (exceljs) / PDF (pdfkit)
        │ Prisma ORM
        ▼
PostgreSQL on Supabase (pooled connection; RLS on, public API roles revoked)
Document store: Supabase Storage private bucket via lib/storage.ts (served only via authenticated route;
                local ./storage/uploads only in development/tests)
```

**Key decisions**

- **Every financial number is computed in the backend from database records.** CAPEX uses `groupBy`/`_sum` on every read. No cached totals can drift, so the dashboard updates the moment an invoice is approved or revoked.
- **Money is `Decimal`** end to end (Prisma `Decimal` / decimal.js), never floats.
- **Services own all rules.** Route handlers and pages never write to the database directly. Every mutation runs in a transaction that also writes the `AuditLog`.
- **AI and Outlook are adapters behind interfaces,** switched on by environment variables. Neither can change an invoice's approval status.

## 2. Data model

```
Store 1─* Project *─1 ProjectFormat
Project 1─* ProjectCategory *─1 Category 1─* Subcategory
ProjectCategory 1─* PurchaseIndent *─1 Subcategory
PurchaseIndent 1─* PurchaseOrder
PurchaseOrder *─* TaxInvoice   (via InvoicePoMapping, with optional allocatedAmount)
TaxInvoice *─1 ProjectCategory, *─1 Subcategory, *─1 Project   (stored once → no double counting)
TaxInvoice 1─* Approval, 1─* Payment, 1─* AiExtraction
PurchaseOrder 1─* Payment (kind=ADVANCE) 1─* Payment (kind=ADVANCE_ADJUSTMENT, also linked to the invoice)
Project 1─* Document (optionally tied to PI / PO / Invoice)
Project 1─* EmailCommunication (optionally tied to PI / PO / Invoice)
AuditLog (user, action, entity, before/after JSON) for every change
User (role: ADMIN | PROJECT_TEAM | FINANCE | MANAGEMENT), Setting (key/value)
```

The full schema with comments is in [prisma/schema.prisma](../prisma/schema.prisma). Status values are validated in
[src/lib/constants.ts](../src/lib/constants.ts). They are stored as text so new statuses need no database change.

**Integrity rules enforced in services**

- A PI's subcategory must belong to the category enabled on its project.
- A PO must reference an existing, active PI. Its `projectId` is derived from the PI, never taken from the client.
- An invoice must link to ≥1 PO, and all linked POs must share a project, category and subcategory.
- Net value = taxable + GST (±₹1). Duplicate (vendor, invoice number) is rejected (DB unique index plus a pre-check).
- Approved invoices are locked. Revoke approval to edit.
- Payments are allowed only on approved invoices, capped at net value. Approval can't be revoked while payments exist.
- Advances can be paid on approved POs (total capped at PO value) and later adjusted against an approved invoice on the same PO; an adjustment counts as paid on the invoice. Advances never affect CAPEX (CLARIFICATIONS #20).

### Status lifecycles

| Entity | Flow |
|--------|------|
| PI / PO | `DRAFT → SUBMITTED → APPROVED → COMPLETED`; `SUBMITTED → REJECTED`; `* → CANCELLED`; `REJECTED/CANCELLED → DRAFT` (reopen) |
| Invoice approval | `DRAFT → SUBMITTED → APPROVED` (**adds to CAPEX**); `SUBMITTED → DISPUTED/REJECTED`; `APPROVED → SUBMITTED` via REVOKE (**removes from CAPEX**, audited) |
| Invoice match | `PENDING_VERIFICATION → MATCHED / PARTIALLY_MATCHED / MISMATCH` (system run), then manual verification by Finance |
| Payment | `PENDING → PARTIALLY_PAID → PAID`, manual `ON_HOLD` override; independent of CAPEX |

Each action stamps the matching document-level date (submission / approval / completion) and records who did it.

## 3. API endpoints

All under `/api`, JSON in and out, session cookie required (except login). Errors use `{ error, details? }` with status 400/401/403/404/409.

| Method | Path | Permission | Purpose |
|--------|------|-----------|---------|
| POST | `/auth/login`, `/auth/logout` | — | Sign in / out (throttled; bcrypt) |
| GET/POST | `/stores`, PATCH `/stores/:id` | view / master:write | Store master |
| GET/POST | `/formats`, PATCH `/formats/:id` | view / master:write | Project formats |
| GET/POST | `/categories`, PATCH `/categories/:id` | view / category:write | Categories |
| POST | `/subcategories`, PATCH `/subcategories/:id` | category:write | Subcategories |
| GET/POST | `/users`, PATCH `/users/:id` | view / user:manage | Users and roles |
| GET/PUT | `/settings` | view / master:write | CAPEX basis |
| GET/POST | `/projects` | view / project:write | List with live totals (filters) / create |
| GET/PATCH | `/projects/:id` | view / project:write | Workspace data / update |
| POST | `/projects/:id/categories` | category:write | Enable a category on a project |
| PATCH/DELETE | `/project-categories/:id` | category:write | Category budget / remove (if unused) |
| GET/POST | `/pis`, GET/PATCH `/pis/:id` | view / txn:write | Purchase indents |
| POST | `/pis/:id/actions` | per action | SUBMIT, APPROVE, REJECT, COMPLETE, CANCEL, REOPEN |
| GET/POST | `/pos`, GET/PATCH `/pos/:id`, POST `/pos/:id/actions` | as PI | Purchase orders |
| GET/POST | `/invoices`, GET/PATCH `/invoices/:id` | view / txn:write | Tax invoices |
| POST | `/invoices/:id/actions` | per action | SUBMIT / APPROVE / REJECT / DISPUTE / REVOKE / COMPLETE |
| POST/DELETE | `/invoices/:id/pos` | txn:write | Link / unlink PO |
| POST | `/invoices/:id/match` | match:run | Run AI or rule-based matching |
| POST | `/invoices/:id/match/verify` | match:verify | Manual verification / override |
| POST | `/invoices/:id/payments`, `/invoices/:id/payment-hold` | payment:write | Record payment / hold |
| POST | `/pos/:id/advances` | payment:write | Record an advance against an approved PO |
| GET/POST | `/invoices/:id/advance-adjustments` | project:view / payment:write | Open advances on linked POs / adjust one against the invoice |
| DELETE | `/payments/:id?reason=` | payment:write | Reverse a payment, advance or adjustment |
| GET/POST | `/extract` (multipart `file`, `kind`=PI\|PO\|INVOICE) | txn:write | Read a document and return values to pre-fill the create form (nothing stored) |
| POST | `/documents` (multipart) | txn:write | Upload (type + magic-byte + size checks, SHA-256) |
| GET | `/documents/:id` | view | Authenticated download |
| GET/POST | `/emails`, PATCH/DELETE `/emails/:id` | view / email:link / email:verify | Email references |
| GET | `/outlook/search?q=` | email:link | Search configured mailbox |
| GET | `/dashboard` | view | KPIs, ageing, category CAPEX, project table |
| GET | `/reports/projects\|transactions?format=xlsx\|csv\|pdf` | report:export | Exports (filters apply) |
| GET | `/audit` | audit:view | Audit log query |
| DELETE | `/records/:type/:id?reason=` (type = project, pi, po, invoice, document, store, format, category, subcategory) | record:delete (Admin) | Permanent deletion with audit copy; refused while dependants exist or the invoice is approved |
| POST | `/account/password` | signed in | Change own password (clears a temporary password) |

RBAC matrix: [src/lib/permissions.ts](../src/lib/permissions.ts).

## 4. Frontend pages

| Route | Content |
|-------|---------|
| `/login` | Sign in |
| `/dashboard` | 11 KPI cards, 8 filters, project summary table, category CAPEX, approval ageing |
| `/projects`, `/projects/new`, `/projects/:id/edit` | Searchable list, creation form (store master, formats, owner, categories) |
| `/projects/:id?tab=` | Workspace tabs: Overview · Categories & CAPEX (expandable, subcategory-level CAPEX) · PIs · POs · Invoices · Approvals & Payments · Documents · Emails · Activity |
| `/pis`, `/pis/new`, `/pis/:id` | PI list, cascading Project→Category→Subcategory form, detail with workflow, dates, POs, docs, emails, history |
| `/pos`, `/pos/new`, `/pos/:id` | Same for POs, with balance-to-invoice |
| `/invoices`, `/invoices/new`, `/invoices/:id` | Upload + auto-match, AI comparison table, manual verification, approval, payments |
| `/approvals` | Queue of pending invoices / PIs / POs with ageing |
| `/payments` | Approved invoices with paid / outstanding, plus PO advances with adjusted / open balance |
| `/emails` | Outlook status and all linked emails |
| `/reports` | Filtered Excel / CSV / PDF exports |
| `/audit` | Global audit log |
| `/admin` | Stores, formats, categories / subcategories, users, settings |

## 5. External integrations

| Integration | Module | Config | Notes |
|-------------|--------|--------|-------|
| Local reader (default) | `src/lib/ai/local-reader.ts` | `AI_PROVIDER=local`, `LOCAL_MAX_PAGES`, `LOCAL_MIN_CONFIDENCE` | pdf.js text layer, Tesseract OCR for scanned pages/images, OCR fixes for amounts and GSTINs, GSTIN check digit, rule-based fields (`parse-text.ts`), each value traced to page + line + confidence. Runs offline. |
| DeepSeek-OCR 2 | `src/lib/ai/ocr.ts` | `AI_PROVIDER=deepseek-ocr`, `OCR_*`, `STRUCTURE_*` | Self-hosted vLLM server (GPU). |
| Anthropic Claude (AI extraction) | `src/lib/ai/extractor.ts` | `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, `AI_MODEL` | PDF or image → structured JSON (JSON-schema structured output, validated with zod). Server-side refusal fallback enabled. Extraction stored in `AiExtraction` for audit. |
| Microsoft Graph (Outlook) | `src/lib/outlook/graph.ts` | `OUTLOOK_TENANT_ID/CLIENT_ID/CLIENT_SECRET/MAILBOX` | Client-credentials flow, `Mail.Read` application permission, read-only. Message metadata is re-fetched server-side when linking. |

## 6. Dependencies

Runtime: `next`, `react`, `@prisma/client`, `zod`, `jose` (JWT), `bcryptjs`, `exceljs`, `pdfkit`, `@anthropic-ai/sdk`, `server-only`.
Dev: `prisma`, `typescript`, `tailwindcss`, `vitest`, `tsx`.

## 7. PRD phase coverage

| Phase | Status |
|-------|--------|
| 1 — Core portal (auth, dashboard, store master, projects, categories, PI, PO, invoice upload, CAPEX, Excel export) | Built |
| 2 — Approval workflow, invoice verification, payments, document management, transaction history, RBAC | Built |
| 3 — AI extraction and matching, Outlook integration, email verification | Built (opt-in via env); **notifications not built** (CLARIFICATIONS #18) |
| 4 — Category / subcategory / store-wise CAPEX, ageing, exports | Category and subcategory CAPEX, ageing and filtered exports built; project-comparison charts can be added on the same services |

## 8. Production notes

- Hosting is Vercel + Supabase (see GO-LIVE.md). Migrations live in `prisma/migrations` (PostgreSQL) and are applied by `prisma migrate deploy` during the Vercel build, through `DIRECT_URL`.
- Back up the database (Supabase Pro daily backups / `pg_dump`) **and** the Storage bucket, which database backups do not include.
- Login throttling is in-memory; use Redis for multiple instances.
- Set a strong `AUTH_SECRET` and serve over HTTPS (cookies are `secure` in production).
