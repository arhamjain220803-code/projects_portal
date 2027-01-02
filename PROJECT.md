# Project CAPEX & Invoice Management Portal

*Complete project document. Last updated: 30 December 2026.*

## 1. Purpose

Store projects buy goods and services through a chain of documents: Purchase Indent (PI), Purchase Order (PO) and Tax Invoice. Until now these have been tracked in spreadsheets and email. This portal brings the whole chain into one place so that:

- every project's **Approved CAPEX** is always correct and up to date,
- each invoice is checked against its PO(s) before it is approved,
- payments, including **advance payments against a PO**, are tracked separately from CAPEX,
- every approval and change is recorded against the person who made it.

**Flow:** Store → Project → Category → Subcategory → PI → PO → Tax Invoice → Approval → Payment.
Advance payments can also be made straight after the PO and later adjusted against the invoice.

## 2. Core business rules

1. **Only approved invoices count toward CAPEX.** Draft, pending, disputed and rejected invoices do not.
2. **No double counting.** An invoice is stored once, even if it is linked to several POs. Its amount is never added twice.
3. **AI and email never approve anything.** Document reading, invoice matching and Outlook linking only suggest values. A Finance user always makes the final decision.
4. **Payments are independent of CAPEX.** Recording, adjusting or reversing a payment never changes CAPEX.
5. **All financial calculations happen on the server**, from database records, using exact decimal maths (no floating point).
6. **Every approval and critical change is logged** with the user, time, and before/after values.
7. **Credentials live only in environment variables** (`.env`), never in code.
8. **Ambiguous rules are not assumed silently.** Each one is listed in [§12 Pending business clarifications](#12-pending-business-clarifications) with the interim behaviour.

## 3. Users and roles

| Role | What they can do |
|------|------------------|
| **Admin** | Everything, including stores, formats, categories, users and settings |
| **Project Team** | Create and edit projects, PIs, POs and invoices; upload documents; submit for approval; run matching; link emails |
| **Finance** | Approve or reject PIs, POs and invoices; verify matches; record payments and PO advances; adjust advances; verify emails |
| **Management** | View everything and export reports (read-only) |

All roles can view every project and the audit log. The full permission matrix is in `src/lib/permissions.ts`.

## 4. Features

### 4.1 Dashboard
- 11 KPI cards: total projects, budget, approved CAPEX, pending CAPEX, paid, outstanding, and others.
- 8 filters: store, project, status, category, date range and more.
- Project summary table, CAPEX by category and approval ageing.

### 4.2 Projects
- Created from the store master, with format, owner, budget and dates.
- Categories are enabled per project, with an optional budget per category.
- The project workspace has these tabs: Overview, Categories & CAPEX (down to subcategory level), PIs, POs, Invoices, Approvals & Payments, Documents, Emails and Activity.

### 4.3 Purchase Indents and Purchase Orders
- PI: a cascading Project → Category → Subcategory selection, then number, date, vendor and amount.
- PO: always raised against an existing PI and inherits its project.
- Lifecycle: `Draft → Submitted → Approved → Completed`, or `Rejected` / `Cancelled`, with reopen allowed.
- Warnings when total PO value exceeds the PI, or total invoiced value exceeds the PO.

### 4.4 Tax Invoices
- Linked to one or more POs. All linked POs must share the same project, category and subcategory.
- Taxable + GST must equal the net value (within ₹1).
- Duplicate check on vendor + invoice number.
- **Invoice-to-PO matching.** Each field is compared as Matched, Partially Matched or Mismatch. Finance then verifies the result by hand.
- Approval lifecycle: `Draft → Submitted → Approved` (**added to CAPEX**). An invoice can also be `Rejected` or `Disputed`. **Revoke** returns an approved invoice to Submitted and **removes it from CAPEX**. A revoke is always audited.
- Approved invoices are locked against editing. To edit one, revoke its approval first.

### 4.5 Reading values from uploaded documents (auto-fill)
On the **New PI**, **New PO** and **New Invoice** forms, the first step is to upload the document. The portal reads it and fills in the form:

- document number and date, vendor and GSTIN,
- the PI / PO number the document quotes; if exactly one PI or PO has that number, it is selected automatically,
- taxable amount, GST and total; a missing taxable or GST figure is calculated from the other two, with a warning if they do not add up,
- description and line items (when reading with Claude).

Filled-in fields are highlighted in **amber** and stay editable. Nothing is saved until the user clicks **Save**. The file is then attached to the new record.

Three reading engines are available; choose one with `AI_PROVIDER`:

| Engine | Setting | Where documents go | Notes |
|--------|---------|-------------------|-------|
| **Local** (current, free) | `AI_PROVIDER="local"` | Nowhere: everything runs on the portal server | PDFs with a text layer are read exactly with pdf.js (no OCR errors). Scanned pages and photos are read with Tesseract OCR, keeping each word's confidence. OCR mix-ups in amounts and GSTINs (O/0, l/1, S/5, Z/7) are corrected and flagged, and GSTINs are checked against their check digit. Built-in rules for Indian GST layouts pull out the fields. |
| **DeepSeek-OCR 2** | `AI_PROVIDER="deepseek-ocr"` | Your own GPU server, so documents stay inside your network | PDF pages are turned into images (first 3 by default) and read as text. Built-in rules for Indian GST layouts then pull out the fields. Optionally, a JSON model set via `STRUCTURE_*` can do that step for better accuracy, but it sends the text to that service. |
| **Claude** (alternative) | `AI_PROVIDER="anthropic"` + `ANTHROPIC_API_KEY` | Anthropic API | Reads the file directly and also returns line items |

With `AI_PROVIDER="none"`, values are typed by hand. The file is still attached.

**Checking the values.** Under the filled-in form, a table shows each value with the page and the exact line it was read from, and its confidence: "Exact text" for a PDF text layer, or the OCR percentage. Values below 85% confidence (`LOCAL_MIN_CONFIDENCE`) or with corrected characters are shown in red and listed as warnings, so they are never trusted silently.

### 4.6 Payments and PO advances
- **Invoice payments** are recorded on approved invoices: amount, date, mode (NEFT, RTGS, IMPS, cheque, UPI, other) and reference. Total payments are capped at the invoice net value.
- **PO advances** can be paid on **Approved** or **Completed** POs. Total advances are capped at the PO value.
- **Advance adjustment.** When the invoice for that PO is approved, Finance adjusts all or part of the advance against it. The adjusted amount counts as paid on the invoice.
- Payment status: `Pending → Partially Paid → Paid`, with a manual **On Hold** override.
- Safeguards:
  - Each reversal requires a reason.
  - A PO with advances cannot be cancelled.
  - An advance with adjustments cannot be reversed.
  - An invoice with payments cannot have its approval revoked.
- The **Payments** page lists outstanding invoices and open PO advances.

### 4.7 Documents
- Upload PDF and image files, with checks on type, true file content and size.
- Each file is fingerprinted with SHA-256 and stored outside the web root.
- Files can only be downloaded by a signed-in user.

### 4.8 Email (Outlook)
- Search a configured Outlook mailbox and link emails to a project, PI, PO or invoice. Uses Microsoft Graph with read-only access.
- Email references can always be added by hand.
- Finance can mark linked emails as verified.

### 4.9 Reports and exports
- Project summary and transaction reports in Excel, CSV or PDF.
- The current filters apply to each export.

### 4.10 Deleting records (Admin only)
- **Delete** buttons on projects, PIs, POs, invoices, documents, stores, formats, categories and subcategories, visible to Admins only.
- A reason is required, and a full copy of the deleted record goes into the audit log.
- Refused while other records depend on the item (delete top-down: invoice → PO → PI → project → store).
- An approved invoice cannot be deleted until its approval is revoked, so CAPEX never changes silently.

### 4.11 Logins and passwords
- New logins (created by an Admin or the bulk import) get a temporary password and must set their own (10+ characters, letters and numbers) before using the portal.
- Everyone can change their password from the sidebar. An Admin reset makes the password temporary again.

### 4.12 Audit trail
- Every create, update, approval, rejection, revoke, payment and reversal is recorded with the user, time and before/after values.
- The audit log is viewable globally and on each record.

## 5. CAPEX calculation

```
Approved CAPEX = sum of APPROVED invoices
                 (net value incl. GST by default; Admin can switch to taxable value)
Pending CAPEX  = sum of Draft + Submitted + Disputed invoices
```

- Totals are calculated fresh on every page load, so the dashboard changes the moment an invoice is approved or revoked.
- An invoice linked to several POs is counted once.
- Advances and payments never change CAPEX.

**Worked example (seed data, Pune Store):** INV001 ₹1,00,000 and INV003 ₹75,000 are approved, INV002 is pending and INV004 is rejected, so **Approved CAPEX = ₹1,75,000**.

## 6. Technology

| Layer | Choice |
|-------|--------|
| App | Next.js 15 (App Router, React 19), TypeScript, Tailwind CSS |
| Database | Prisma ORM on PostgreSQL, hosted on Supabase (row-level security on, public API roles locked out). Tests use a throw-away embedded PostgreSQL |
| File storage | Supabase Storage, private bucket `documents` (local folder only in development/tests) |
| Hosting | Vercel (Mumbai region) + Supabase (Mumbai) |
| Auth | Email + password (bcrypt), signed session cookie (JWT, httpOnly), login throttling |
| Validation | zod |
| Exports | exceljs (Excel), pdfkit (PDF), CSV |
| Document reading | Local: pdf.js (pdfjs-dist) + Tesseract (tesseract.js, offline English data). Alternatives: DeepSeek-OCR 2 via vLLM (self-hosted) or Anthropic Claude. pdf-to-img for PDF → image |
| Email | Microsoft Graph (client credentials, `Mail.Read`) |
| Tests | Vitest (unit and integration, on a throw-away database) |

### Architecture

```
Browser ──HTTPS──► Next.js app
                    ├─ middleware ........ session check on every page and API
                    ├─ app/(portal) ...... pages
                    ├─ app/api ........... REST endpoints: auth → permission → validation → service
                    ├─ services .......... all business rules; each change runs in a transaction and writes the audit log
                    ├─ lib/ai ............ document reading (DeepSeek-OCR 2 / Claude) and field parser
                    ├─ lib/matching ...... invoice ↔ PO comparison
                    └─ lib/outlook ....... Microsoft Graph client
                          │ Prisma
                          ▼
                    Database  +  storage/uploads (documents)
```

### Data model (summary)

```
Store 1─* Project *─1 ProjectFormat
Project 1─* ProjectCategory *─1 Category 1─* Subcategory
PurchaseIndent *─1 ProjectCategory, *─1 Subcategory
PurchaseIndent 1─* PurchaseOrder
PurchaseOrder *─* TaxInvoice                  (InvoicePoMapping)
TaxInvoice 1─* Approval, Payment, AiExtraction
PurchaseOrder 1─* Payment (ADVANCE) 1─* Payment (ADVANCE_ADJUSTMENT → TaxInvoice)
Project 1─* Document, EmailCommunication
AuditLog, User, Setting
```

## 7. Folder layout

```
prisma/              schema.prisma, migrations, seed.ts (sample data)
src/app/(portal)/    pages: dashboard, projects, pis, pos, invoices, approvals, payments, emails, reports, audit, admin
src/app/api/         REST endpoints
src/services/        business logic: capex, invoices, payments, pis, pos, matching, reports, documents, emails …
src/lib/             auth, permissions, validation, constants, money, prefill, ai/, matching/, outlook/, export
src/components/      UI components and forms (DocumentReader, PiForm, PoForm, InvoiceForm, payment panels …)
tests/               unit and integration tests
docs/                ARCHITECTURE.md (full API and page map), CLARIFICATIONS.md
storage/uploads/     uploaded documents (git-ignored)
```

## 8. Running the portal locally

**You need:** Node.js 20 or newer. No database installation is needed.

```bash
npm install
cp .env.example .env            # then set AUTH_SECRET to a long random string
npx prisma migrate deploy        # create the database
npm run db:seed                  # master lists only (add :demo for sample data)
npm run dev                      # open http://localhost:3000
```

`npm run dev` clears the `.next` build folder before starting. This works around file-locking by OneDrive.

### Local login

The local database was cleared for go-live on 30 December 2026. One local login remains: **admin@example.com** / `Password@123`. For sample data on a fresh database: `npm run db:reset` then `npm run db:seed:demo` (logins project@ / finance@ / management@example.com, same password).

### Useful commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Start the development server |
| `npm test` | Run all tests |
| `npm run typecheck` | TypeScript check |
| `npm run build && npm start` | Production build and run |
| `npm run db:migrate` | Create a migration after a schema change |
| `npm run db:seed` | Master lists only (categories, subcategories, formats); safe for production |
| `npm run db:seed:demo` | Demo users and sample projects (empty local database only) |
| `npm run users:import -- users.csv` | Create logins in bulk with temporary passwords |
| `npm run supabase:setup` | Apply migrations, load master lists, create/check the private bucket and security |
| `npm run supabase:migrate-data -- --yes` | One-time copy of the old local SQLite data into an empty Supabase |
| `npm run golive:reset -- --yes --keep <admin email>` | Clear all data except master lists (take a Supabase backup first) |
| `npm run db:reset` | **Erases** a local PostgreSQL database and re-seeds it (refuses non-local URLs) |
| `npm run db:studio` | Browse the database |

## 9. Configuration (`.env`)

| Setting | Purpose |
|---------|---------|
| `DATABASE_URL` | Supabase transaction pooler (port 6543) + `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | Supabase session pooler (port 5432), used for migrations |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` | Document storage (service-role key is server-only and secret) |
| `BOOTSTRAP_ADMIN_EMAIL`, `_NAME`, `_PASSWORD` | First Admin, created by the seed only on an empty database |
| `AUTH_SECRET`, `SESSION_HOURS` | Session signing secret and lifetime |
| `STORAGE_DIR`, `MAX_UPLOAD_MB` | Local upload folder (development only) and size limit (4 on Vercel) |
| `AI_PROVIDER` | `local` (default), `deepseek-ocr`, `anthropic` or `none` |
| `LOCAL_MAX_PAGES`, `LOCAL_MIN_CONFIDENCE` | Local reader: PDF pages read (default 5) and the OCR confidence below which a value is flagged (default 85) |
| `OCR_BASE_URL`, `OCR_API_KEY`, `OCR_MODEL` | DeepSeek-OCR 2 server address (e.g. `http://<gpu-server>:8000/v1`), optional key, model name |
| `OCR_MAX_PAGES`, `OCR_TIMEOUT_SECONDS` | Pages read per PDF (default 3) and timeout (default 120 s) |
| `STRUCTURE_BASE_URL`, `STRUCTURE_API_KEY`, `STRUCTURE_MODEL` | Optional model that turns OCR text into fields (sends text outside your network) |
| `ANTHROPIC_API_KEY`, `AI_MODEL` | Claude key and model (when `AI_PROVIDER="anthropic"`) |
| `OUTLOOK_TENANT_ID`, `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET`, `OUTLOOK_MAILBOX` | Outlook integration |

`.env` is git-ignored. Never paste keys into chat, email or code. After any change to `.env`, restart the portal.

### Setting up DeepSeek-OCR 2

DeepSeek-OCR 2 is open-source and has no hosted API. It must run on a machine with an NVIDIA GPU: 8 GB of video memory at minimum, 16 GB recommended.

```bash
pip install vllm
vllm serve deepseek-ai/DeepSeek-OCR-2 --port 8000
```

Then set `AI_PROVIDER="deepseek-ocr"` and `OCR_BASE_URL="http://<that-machine>:8000/v1"` in `.env` and restart the portal. Until `OCR_BASE_URL` is set, the upload step shows a message saying it needs the server address, and values are typed by hand.

References: [model card](https://huggingface.co/deepseek-ai/DeepSeek-OCR-2) · [vLLM recipe](https://docs.vllm.ai/projects/recipes/en/latest/DeepSeek/DeepSeek-OCR-2.html)

### Setting up Outlook

1. Register an Azure AD app with the **application** permission `Mail.Read`.
2. Have an admin grant consent.
3. Ideally, limit the app to the projects mailbox with an Exchange application access policy.
4. Fill in the four `OUTLOOK_*` settings.

## 10. Testing and verification

- **64 automated tests**, all passing. They cover:
  - CAPEX rules and double-counting
  - the invoice, PI and PO lifecycles
  - payments, PO advances and adjustments
  - matching
  - document-value pre-fill
  - the DeepSeek-OCR text parser
- TypeScript check passes.
- End-to-end checks were run in the browser flow for advances and auto-fill.
- The local reader was tested in the running portal on a text PDF (0.6 s, exact), a scanned PDF (2.8 s) and a photo-style PNG (1.1 s); all fields were read correctly and traced to their lines.
- The DeepSeek-OCR 2 flow was verified against a stand-in server that behaves like vLLM. It has not yet been tested against the real model, because a GPU server is still needed.

## 11. Going live

See **[docs/GO-LIVE.md](docs/GO-LIVE.md)**: hosting architecture on Vercel + Supabase (≈ US$45/month on the Pro plans), Supabase setup, role matrix, security, go-live steps, the login list format and day-to-day operations. The Vercel build (`vercel-build`) applies migrations and adds missing master lists before each release.

## 12. Pending business clarifications

Each rule below was implemented in a safe interim way that is easy to change. Please confirm or correct each one before go-live. Full detail, including where each rule lives in the code, is in `docs/CLARIFICATIONS.md`.

| # | Question | Interim behaviour |
|---|----------|-------------------|
| 1 | What is "PO2" (invoice-linked PO) in business terms? | Not a separate record; invoices link to POs |
| 2 | Are PI/PO numbers unique company-wide or per project? | Company-wide |
| 3 | Does CAPEX include GST? | Admin setting; default includes GST |
| 4 | Is the PO amount GST-inclusive? | Assumed yes |
| 5 | May PO total exceed PI (or invoices exceed PO)? | Warning only |
| 6 | Who approves PIs/POs; multi-level by value? | Single level: Finance/Admin |
| 7 | Invoice across POs of different subcategories? | Blocked |
| 8 | Should TDS / retention reduce the payable amount? | Not modelled |
| 9 | Outlook: shared mailbox or each user's mailbox? | One shared mailbox, read-only |
| 10 | What counts as "Pending CAPEX"? | Draft + Submitted + Disputed |
| 11 | Can Finance approve an unmatched invoice? | Yes, with a mandatory comment |
| 12 | Revoke an approved invoice that has payments? | Blocked until payments are reversed |
| 13 | Is a vendor master (GSTIN, PAN, bank) needed? | Free-text vendor name |
| 14 | What defines a duplicate invoice? | Vendor + invoice number |
| 15 | Should Project Team see only their own projects? | Everyone sees all projects |
| 16 | Meaning of "Start Date" vs document date | Separate optional field |
| 17 | Should projects auto-complete? | Manual status only |
| 18 | Notifications: channel and triggers? | Not built yet |
| 19 | May documents be sent to an external AI service? | Not needed: the local reader keeps them on the portal server |
| 20 | Advance rules: stage, cap, adjustment, CAPEX effect | Approved POs only; capped at PO value; adjusted against invoices; never CAPEX |
| 21 | Which fields must be read from documents? | Number, date, vendor, GSTIN, reference, amounts; all editable |
| 22 | Is storing records and documents with Supabase / Vercel in the Mumbai region acceptable? | Planned hosting; confirm with IT |
| 23 | Who may permanently delete records? | Admin only, with a reason; approved invoices must be revoked first |

## 13. Known limitations and next steps

- The local reader does not read line items or descriptions, and unusual invoice layouts may leave some fields blank for the user to fill in. Handwritten documents and poor photos read badly with Tesseract.
- Possible next steps for reading: highlight the source box inside a PDF preview; learn from user corrections per vendor layout; table extraction for line items.
- DeepSeek-OCR 2 (needs a GPU server) and Claude remain available as alternatives.
- Notifications (email or Teams) are not built (clarification #18).
- Project-comparison charts can be added on top of the existing reporting services.
- The project currently lives inside OneDrive; move it to a normal folder under git.
