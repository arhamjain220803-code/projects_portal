# Go-live plan and architecture

*Project CAPEX & Invoice Management Portal · 30 December 2026*

## 1. Recommended hosting: Render

The portal is one web application (screens, API and document reader together), a PostgreSQL database, and a folder of uploaded documents. Render runs this as-is:

```
 Users (browser, any device)
        │  HTTPS  (https://capex-portal.onrender.com or your own sub-domain)
        ▼
┌──────────────────────────── Render · Singapore region ────────────────────────────┐
│  Web service "capex-portal"  (Node 22, Next.js, plan: Standard, 2 GB RAM)          │
│   ├─ Screens + API: sign-in, projects, PI → PO → invoice, approvals, payments     │
│   ├─ Role checks on every request (Admin / Project Team / Finance / Management)   │
│   ├─ Document reader: pdf.js text + Tesseract OCR, runs inside the service        │
│   └─ Persistent disk /var/data (5 GB): uploaded PI / PO / invoice files           │
│                    │ private network                                               │
│                    ▼                                                               │
│  PostgreSQL "capex-db" (managed, daily backups): all records + full audit log     │
└────────────────────────────────────────────────────────────────────────────────────┘
        │ optional, read-only
        ▼
 Microsoft 365 / Outlook (Graph API, Mail.Read on one projects mailbox)
```

| Component | Render plan | Approx. cost / month* | Why |
|---|---|---|---|
| Web service | Standard (2 GB RAM) | US$25 | OCR of scanned invoices needs memory; Starter (512 MB, US$7) is enough for text PDFs only |
| PostgreSQL | Basic-256mb | US$6 | Managed database with backups. Free databases are deleted after 30 days |
| Persistent disk | 5 GB | ~US$1.25 | Uploaded documents survive restarts and deploys; Render snapshots disks daily |
| **Total** | | **≈ US$32 (≈ ₹2,700)** | |

\*Check current prices on render.com/pricing. **Free plans are not suitable**: the free web service sleeps after 15 minutes idle and cannot have a disk, so uploads would be lost.

Everything above is described in [render.yaml](../render.yaml), so Render creates it in one step.

**Why not Vercel (for now).** Vercel runs code as short-lived functions with no permanent disk. Uploaded invoices would disappear unless document storage is moved to a cloud file service (e.g. Vercel Blob or S3), and OCR of scanned pages may exceed its time and size limits. This can be built later if needed; Render needs no code changes.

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
- Documents are stored outside the web folder and only served to signed-in users.
- Document reading runs inside the portal: no invoice is sent to an outside AI service.
- Secrets (`AUTH_SECRET`, Outlook keys) live only in Render's environment settings, never in the code.

**Data location:** records and documents are stored in Render's Singapore region. Confirm this meets company policy for financial documents (CLARIFICATIONS #22).

## 4. Go-live steps

| # | Step | Who | Detail |
|---|---|---|---|
| 1 | Clear test data | done | Local database cleared on 30 Dec 2026 (backup in `prisma/backups/`). Production starts empty. |
| 2 | Put the code in a private GitHub repository | you / me | Render deploys from GitHub. This also takes the project out of OneDrive. |
| 3 | Create the Render account (company email) and add a payment card | you | |
| 4 | Render → **New → Blueprint** → choose the repository | you | Creates the database, web service and disk from `render.yaml`. First deploy ≈ 5–10 min. |
| 5 | Create the first logins | me / Admin | Render → capex-portal → **Shell**: `npm run users:import -- users.csv` (see §5). Or create the first Admin there, and that Admin adds everyone else in **Admin & Masters → Users**. |
| 6 | Set up masters | Admin | Add stores; review the 9 categories / 31 subcategories and 3 formats. |
| 7 | Pilot | 2–3 users | One real project end to end: PI → PO → invoice upload → approval → payment. |
| 8 | Share the link and temporary passwords | Admin | Each person privately. They set their own password at first sign-in. |
| 9 | Optional: own sub-domain (e.g. `capex.yourcompany.com`) | IT | Render → Settings → Custom domain, plus one DNS record. |
| 10 | Optional: Outlook | IT | Azure app with `Mail.Read`, then the four `OUTLOOK_*` settings in Render. |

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
| Deploy a new version | Push to GitHub, then Render → **Manual Deploy**. Database changes apply automatically before the new version starts. |
| Backups | Database: Render daily backups (restore from the dashboard). Documents: daily disk snapshots. |
| Someone forgot their password | Admin → Users → set a temporary password (they must change it at next sign-in). |
| Someone leaves | Admin → Users → **Deactivate** (history is kept; do not delete). |
| Clear data again (e.g. after a training run) | `npm run golive:reset -- --yes --keep <admin email>`. Take a database backup first. |
| Health | Render dashboard shows logs, memory and restarts; it checks `/login` every few seconds. |

## 7. Before inviting everyone

- Answer the open business questions in [CLARIFICATIONS.md](CLARIFICATIONS.md). The portal works with the interim rules, but they should be confirmed.
- Confirm hosting location and cost with IT / management.
- Do the pilot (step 7) on the live site before the wider launch.
