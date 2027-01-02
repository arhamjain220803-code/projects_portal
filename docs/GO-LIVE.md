# Go-live plan and architecture

*Project CAPEX & Invoice Management Portal · updated 2 January 2027*

## 1. Hosting: Vercel + Supabase

The portal runs on **Vercel** (https://projects-portal-eight.vercel.app). Vercel only runs the app; all records and uploaded documents live in **Supabase**: PostgreSQL for data, Storage for files. Sign-in and roles stay inside the portal (Supabase Auth is not used), and the browser never talks to Supabase directly.

```
 Users (browser, any device)
        │  HTTPS
        ▼
┌──────────── Vercel · Mumbai (bom1) ─────────────────────────────────────┐
│  Next.js app: screens + API, role checks on every request               │
│  Document reader (pdf.js text + Tesseract OCR) runs inside the functions │
└───────┬───────────────────────────────────────┬─────────────────────────┘
        │ Prisma, transaction pooler (6543)      │ service-role key (server only)
        ▼                                        ▼
┌──────────── Supabase · Mumbai (ap-south-1) ─────────────────────────────┐
│  PostgreSQL: all records + full audit log   (row-level security ON,     │
│              no access for the public anon/authenticated API roles)     │
│  Storage: private bucket "documents" - PI / PO / invoice files          │
└─────────────────────────────────────────────────────────────────────────┘
        │ optional, read-only
        ▼
 Microsoft 365 / Outlook (Graph API, Mail.Read on one projects mailbox)
```

### One-time setup

1. **Supabase** (supabase.com, company email) → *New project*, region **Mumbai (ap-south-1)**, a strong database password.
2. *SQL Editor* → create a dedicated database user for the portal (choose your own password):
   ```sql
   create user "prisma" with password 'CHOOSE-A-LONG-PASSWORD' bypassrls createdb;
   grant "prisma" to "postgres";
   grant usage, create on schema public to prisma;
   grant all on all tables in schema public to prisma;
   grant all on all routines in schema public to prisma;
   grant all on all sequences in schema public to prisma;
   alter default privileges for role postgres in schema public grant all on tables to prisma;
   alter default privileges for role postgres in schema public grant all on routines to prisma;
   alter default privileges for role postgres in schema public grant all on sequences to prisma;
   ```
3. *Connect* (top bar) → *ORMs → Prisma*, and put the `prisma` user and its password into the strings:
   - **Transaction pooler** (port 6543) → `DATABASE_URL`, with `?pgbouncer=true&connection_limit=1` at the end
   - **Session pooler** (port 5432) → `DIRECT_URL` (used for database migrations)
4. *Storage → S3 Connection* → **New access key** → `SUPABASE_S3_ACCESS_KEY_ID` / `SUPABASE_S3_SECRET_ACCESS_KEY` (secret: only in Vercel / `.env`, never in code or chat). `SUPABASE_URL` is `https://<project-ref>.supabase.co`; `SUPABASE_S3_REGION` is the project region. (The service_role key also works instead, as `SUPABASE_SERVICE_ROLE_KEY`.)
5. *Project Settings → Data API*: turn the Data API **off** (the portal uses only Prisma). The database migrations also switch on row-level security and remove access for the public API roles, as a second lock.
6. Put the same values in the local `.env` and run `npm run supabase:setup`. It applies the migrations, loads the master lists, creates the **private** `documents` bucket and checks security and a test upload.
7. **Vercel** → Project → *Settings → Environment Variables* (Production):

| Name | Value |
|---|---|
| `DATABASE_URL` | transaction pooler string + `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | session pooler string |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_S3_REGION` | project region, e.g. `eu-west-1` |
| `SUPABASE_S3_ACCESS_KEY_ID`, `SUPABASE_S3_SECRET_ACCESS_KEY` | Storage → S3 Connection → access key (secret) |
| `SUPABASE_BUCKET` | `documents` |
| `AUTH_SECRET` | long random string: `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"` |
| `AI_PROVIDER` | `local` |
| `MAX_UPLOAD_MB` | `4` (Vercel rejects requests over 4.5 MB) |
| `BOOTSTRAP_ADMIN_EMAIL`, `_NAME`, `_PASSWORD` | only for a brand-new empty database: first Admin, temporary password |

8. *Deployments* → latest → **Redeploy** (untick *use existing build cache*). Each build (`vercel-build`) applies new database migrations and adds missing master lists before the new version goes live.

**Moving the existing local data (one time).** The 3 existing logins, master lists and audit history in the old local database (`prisma/dev.db`) are copied with `npm run supabase:migrate-data -- --dry-run` (preview) and then `-- --yes`. It only runs into a database with no users and no projects, writes everything in one transaction, keeps ids and password hashes, uploads any stored document files, and checks the row counts.

### Plans and limits

| Service | Plan | Approx. cost / month* | Why |
|---|---|---|---|
| Vercel | Pro | US$20 | Hobby is for non-commercial use only |
| Supabase | Pro | US$25 | Free pauses after a week without activity and has **no backups**; Pro has daily backups (7 days) |
| **Total** | | **≈ US$45 (≈ ₹3,800)** | |

\*Check current prices. Limits on Vercel: uploads up to ~4 MB per file; a document read must finish within 60 s (a few pages of OCR takes 2–10 s). Supabase database backups do **not** include Storage files; see §6.

## 2. Who can do what

| Action | Admin | Project Team | Finance | Management |
|---|:-:|:-:|:-:|:-:|
| View dashboard, projects, PIs, POs, invoices, payments, audit log | ✓ | ✓ | ✓ | ✓ |
| Export reports (Excel / CSV / PDF) | ✓ | ✓ | ✓ | ✓ |
| Create / edit projects and their categories | ✓ | ✓ | | |
| Create PIs, POs and invoices; upload documents; submit | ✓ | ✓ | | |
| Approve / reject PIs and POs | ✓ | | ✓ | |
| Approve / reject / revoke invoices (changes CAPEX) | ✓ | | ✓ | |
| Verify invoice-to-PO matching | ✓ | | ✓ | |
| Record payments and PO advances, adjust advances | ✓ | | ✓ | |
| Link emails / verify emails | ✓ | ✓ / – | ✓ / ✓ | |
| Stores, formats, categories, users, settings | ✓ | categories only | | |
| **Permanently delete records** | ✓ | | | |

**Deleting** (Admin only) asks for a reason and keeps a full copy in the audit log. It is refused while other records depend on the item (e.g. a PO with invoices), and an approved invoice must have its approval revoked first, so CAPEX never changes silently.

## 3. Security

- Sign-in with email + password (stored as bcrypt hashes); 5 failed attempts lock the email for 5 minutes.
- **Temporary passwords:** every new login, and every password reset by an Admin, must choose their own password (10+ characters, letters and numbers) before using the portal. Anyone can change their password from the sidebar.
- Session cookie is HTTPS-only and expires after 12 hours (`SESSION_HOURS`).
- Every approval, payment, edit and deletion is logged with the user and time.
- Documents are kept in a **private** Supabase bucket and only served through the portal to signed-in users; there are no public links.
- The database has row-level security on every table and no grants for Supabase's public API roles, so the Supabase anon key cannot read anything.
- Document reading runs inside the portal: no invoice is sent to an outside AI service.
- Secrets (`AUTH_SECRET`, database strings, `SUPABASE_SERVICE_ROLE_KEY`, Outlook keys) live only in Vercel's environment settings and the local `.env`, never in the code. The service-role key is used on the server only.

**Data location:** records and documents are stored in Supabase's Mumbai region and processed by Vercel in Mumbai. Confirm this meets company policy for financial documents (CLARIFICATIONS #22).

## 4. Go-live steps

| # | Step | Who | Detail |
|---|---|---|---|
| 1 | Clear test data | done | Local database cleared on 30 Dec 2026 (backup in `prisma/backups/`). Production starts empty. |
| 2 | Put the code in a private GitHub repository connected to Vercel | you / me | Also takes the project out of OneDrive. |
| 3 | Create Supabase (Pro) and set the Vercel variables | you | §1 steps 1–7. Keys go straight into Vercel / `.env`. |
| 4 | Prepare Supabase and move the existing logins | me | `npm run supabase:setup`, then `npm run supabase:migrate-data -- --yes`; redeploy Vercel and test sign-in and a document upload. |
| 5 | Create the remaining logins | Admin | **Admin & Masters → Users**, or `npm run users:import -- users.csv` with the Supabase values in `.env` (see §5). |
| 6 | Set up masters | Admin | Add stores; review the 9 categories / 31 subcategories and 3 formats. |
| 7 | Pilot | 2–3 users | One real project end to end: PI → PO → invoice upload → approval → payment. |
| 8 | Share the link and temporary passwords | Admin | Each person privately. They set their own password at first sign-in. |
| 9 | Optional: own sub-domain (e.g. `capex.yourcompany.com`) | IT | Vercel → Settings → Domains, plus one DNS record. |
| 10 | Optional: Outlook | IT | Azure app with `Mail.Read`, then the four `OUTLOOK_*` settings in Vercel. |

## 5. Logins to create

Send me the list in this format (also in [scripts/users-template.csv](../scripts/users-template.csv)):

```
name,email,role
Full Name,person@company.com,Admin
Full Name,person@company.com,Project Team
Full Name,person@company.com,Finance
Full Name,person@company.com,Management
```

`npm run users:import -- users.csv` creates them all with random temporary passwords and writes a `credentials-<date>.csv` file. Share each password privately, then delete that file. Existing emails are skipped, unknown roles are reported.

At least **two Admins** are recommended, so one can reset the other's password.

## 6. Running the live portal

| Task | How |
|---|---|
| Deploy a new version | Push to GitHub; Vercel builds and deploys automatically. Database changes apply during the build. |
| Backups | Database: Supabase Pro daily backups (Database → Backups), plus a monthly `pg_dump` with `DIRECT_URL` kept by IT. Documents: Supabase backups do not cover Storage, so copy the `documents` bucket periodically (e.g. with the Supabase CLI or S3-compatible access). |
| Someone forgot their password | Admin → Users → set a temporary password (they must change it at next sign-in). |
| Someone leaves | Admin → Users → **Deactivate** (history is kept; do not delete). |
| Clear data again (e.g. after a training run) | `npm run golive:reset -- --yes --keep <admin email>` with the Supabase values in `.env`. Take a database backup first; document files are deleted from the bucket. |
| Health | Vercel → Logs / Observability for errors; Supabase → Reports for database and storage use. `npm run supabase:setup` re-checks the whole setup at any time. |

## 7. Before inviting everyone

- Answer the open business questions in [CLARIFICATIONS.md](CLARIFICATIONS.md). The portal works with the interim rules, but they should be confirmed.
- Confirm hosting location and cost with IT / management.
- Do the pilot (step 7) on the live site before the wider launch.
