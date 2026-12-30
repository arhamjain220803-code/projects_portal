<<<<<<< HEAD
# Project CAPEX & Invoice Management Portal

A centralised portal for store projects:
**Store → Project → Category → Subcategory → PI → PO → Tax Invoice → Approval → Payment**.
Approved Project CAPEX is calculated live in the backend, and **only approved invoices count toward it**.

- Architecture, schema, API and page map: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Open business questions and the interim rules used for each: [docs/CLARIFICATIONS.md](docs/CLARIFICATIONS.md)

## Run locally in VS Code

**Prerequisite:** Node.js 20 or newer (tested on 24). No database install is needed, because local dev uses SQLite.

```bash
# 1. Install dependencies
npm install
#    npm 11+ may hold back install scripts; if so, approve Prisma & esbuild:
npm approve-scripts prisma @prisma/client @prisma/engines esbuild && npm rebuild

# 2. Configure environment
cp .env.example .env
#    then set AUTH_SECRET to a long random string:
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"

# 3. Create the database and load sample data
npx prisma migrate deploy
npm run db:seed          # master lists; add `npm run db:seed:demo` for sample data

# 4. Start the app
npm run dev          # http://localhost:3000
```

In VS Code you can also press **F5**: [.vscode/launch.json](.vscode/launch.json) has "Next.js: dev server" and "Vitest: run tests" configurations.

### Sample logins (`npm run db:seed:demo`, password `Password@123`)

| Email | Role | Can do |
|-------|------|--------|
| admin@example.com | Admin | Everything, including masters, users and settings |
| project@example.com | Project Team | Create projects, PIs, POs and invoices; upload documents; submit |
| finance@example.com | Finance | Verify matches; approve, reject or revoke invoices; approve PIs and POs; record payments |
| management@example.com | Management | View everything and export reports (read-only) |

The seeded **Pune Store** project reproduces the PRD §8.2 example. INV001 (₹1,00,000) and INV003 (₹75,000) are approved, INV002 is pending, INV004 is rejected, so **Approved CAPEX = ₹1,75,000**. Mumbai has an invoice linked to two POs, which shows that CAPEX is not double-counted.

## Common commands

| Command | Purpose |
|---------|---------|
| `npm run dev` | Development server |
| `npm test` | Unit and integration tests (Vitest; uses a throw-away temp SQLite DB) |
| `npm run typecheck` | TypeScript check |
| `npm run build && npm start` | Production build and serve |
| `npm run db:migrate` | Create a new migration after editing `prisma/schema.prisma` |
| `npm run db:seed` | Master lists only (categories, subcategories, formats); safe for production |
| `npm run db:seed:demo` | Demo users and sample projects (empty local database only) |
| `npm run users:import -- users.csv` | Create logins in bulk with temporary passwords ([template](scripts/users-template.csv)) |
| `npm run golive:reset -- --yes --keep <admin email>` | Clear all data except master lists (backs up first) |
| `npm run db:reset` | **Destroys** the local dev DB, re-applies migrations and re-seeds |
| `npm run db:studio` | Browse the database |

## Optional integrations

**Reading PI / PO / invoice documents - local and free (default).** `AI_PROVIDER="local"` needs no server, key or GPU. PDFs that contain text are read exactly with pdf.js; scanned pages and images are OCR'd with Tesseract (tesseract.js, English data bundled via `@tesseract.js-data/eng`, so it works offline). Each value is shown with the page and line it came from and its confidence; OCR values below `LOCAL_MIN_CONFIDENCE` (85) or with corrected characters are flagged. Code: `src/lib/ai/local-reader.ts`.

**Reading PI / PO / invoice documents with DeepSeek-OCR 2 (self-hosted, alternative).** DeepSeek-OCR 2 is open-source and runs on your own GPU server (NVIDIA, 16 GB+ VRAM recommended):

```bash
pip install vllm
vllm serve deepseek-ai/DeepSeek-OCR-2 --port 8000
```

Then in `.env`: `AI_PROVIDER="deepseek-ocr"` and `OCR_BASE_URL="http://<gpu-server>:8000/v1"`, and restart. PDF pages are rendered to images (first `OCR_MAX_PAGES`), read by the OCR server, and the fields are extracted by the built-in parser. For better accuracy on unusual layouts, optionally set `STRUCTURE_BASE_URL` / `STRUCTURE_API_KEY` / `STRUCTURE_MODEL` to any OpenAI-compatible JSON-mode model (this sends the OCR text to that service).

**Reading PI / PO / invoice documents (Claude, alternative).** Set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `.env`, then restart. On the New PI, New PO and New Invoice forms, upload the document first: the number, date, vendor, amounts and GST are read and filled in for you to check (highlighted in amber). With AI off, type the values; the file is still attached.

**AI invoice extraction (Claude).** Set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `.env`. When an invoice PDF or image is uploaded, Claude extracts:

- vendor, invoice number, date and PO reference
- taxable amount, GST and total
- line items

The portal then compares these with the linked PO(s). Results are advisory: a Finance user verifies them, and AI never approves anything. With AI off, a rule-based comparison of the entered data runs instead. Confirm company data policy first (CLARIFICATIONS #19).

**Outlook (Microsoft Graph).** Register an Azure AD app with the *application* permission `Mail.Read` and have an admin grant consent. Ideally restrict the app to the projects mailbox using an Exchange application access policy. Then set `OUTLOOK_TENANT_ID`, `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET` and `OUTLOOK_MAILBOX`. "Find in Outlook" then appears on PI, PO, invoice and project pages. Email references can always be added manually.

## Moving to PostgreSQL (production)

1. In `prisma/schema.prisma`, set `provider = "postgresql"` and point `DATABASE_URL` at Postgres.
2. Regenerate migrations for Postgres: remove `prisma/migrations`, then run `npx prisma migrate dev --name init`.
3. Deploy with `npx prisma migrate deploy`.
4. Back up the database and the `STORAGE_DIR` folder (or move documents to blob storage).

## Project layout

```
prisma/              schema.prisma, migrations, seed.ts
src/app/(portal)/    pages (dashboard, projects, pis, pos, invoices, approvals, payments, emails, reports, audit, admin)
src/app/api/         REST endpoints
src/services/        business logic (capex, invoices, payments, matching, reports, …)
src/lib/             auth/session, permissions, validation, money, matching, ai, outlook, export
src/components/      UI components and forms
tests/               unit + integration tests
docs/                architecture & business clarifications
```

> **Note:** this folder is inside OneDrive. `node_modules`, `.next` and the SQLite DB sync slowly and can get locked. Consider moving the project to a non-synced folder (e.g. `C:\dev\capex-portal`) or excluding those folders from sync.
=======
# projects_portal
>>>>>>> 86a78313ce896fb46f742a2ddeef64acdeb90f90
