# ROADMAP_SPEC_ADDITIONS.md — NovaCRM

Source: 「ကိုယ်ပိုင် CRM System 仕様書（မြန်မာဘာသာ）」 (Dec 22, 2026).
This file lists the functions the spec requires that NovaCRM (M1–M6) does not have yet,
and orders them into milestones M7–M17. Claude Code: read CLAUDE.md first, then this file.
Merge these milestones into CLAUDE.md §12 when asked. Explain plans to the developer in Burmese.

---

## 0. Already covered by M1–M6 (no new work, only check against the spec)

| Spec item                              | NovaCRM                                            |
| -------------------------------------- | -------------------------------------------------- |
| Account / Contact / Opportunity / Lead | M3–M4 standard objects                             |
| Custom object / field from the screen  | M3 (24 field types)                                |
| List, Kanban, Search                   | M6-C, M6-E                                         |
| Activity, Task                         | M6-D                                               |
| Role / profile permissions             | M2-D, M4 (object + field-level security)           |
| Report, Dashboard                      | M6-F, M6-G (built in, no Metabase needed)          |
| CSV export (basic)                     | M6-E list view export (UTF-8 BOM) — extended in M9 |

Spec item "row-level visibility per employee": the boss's current answer is **not needed** (spec §10 No.4).
Do not build it now; keep the record model ready (owner_id exists) so it can be added later.

---

## 1. Rules from the spec that apply to every milestone

- **Data location:** production data in Japan (AWS Tokyo), backups in Osaka (spec §7).
- **Personal data and overseas developers (APPI 越境移転):** developers outside Japan must **never**
  connect to production or use production data. Development and test environments use **fake data only**.
  Never write code, scripts or docs that copy production data to a developer machine.
- **Own design:** do not copy Salesforce logos, icons, screens or product names into the UI (spec §9).
  Use NovaCRM's own design system. Keep Salesforce terms only in internal docs for comparison.
- **Scope control (spec §9 biggest risk):** each milestone has a fixed scope. New ideas go to a backlog
  list in CLAUDE.md and are decided at the next milestone, not added mid-milestone.
- **Targets (spec §7):** screen shown within 3 seconds; 2FA required; encryption in transit and at rest;
  daily backup kept 30 days; recovery within 8 hours to the previous day's state.

---

## 2. Milestones

### Stage 1 — needed before replacing Salesforce

#### M7 — Demo deploy for the trial phase (試行 + 要件定義)

Spec §8: the trial must show the main business with realistic **fake** data and produce the list of missing functions.

- Deploy to Render (API) + Neon (PostgreSQL) + Vercel (web) as planned; Redis on Render or Upstash.
- Seed a realistic fake dataset: 300 accounts, 800 contacts, 500 opportunities, 200 orders, activities.
  Japanese company names, addresses, phone numbers — all fictional.
- Demo users for each profile. A banner 「デモ環境 — 架空のデータです」.
- Feedback form page (or link) so the Japanese side can list missing functions per screen.
- Acceptance: the Japanese side can log in from Japan and walk through account → opportunity → report.

#### M8 — Order (注文書) with line items and Japanese tax

Spec §5 (楽楽販売 section). Order is recorded in Stage 1; the 楽楽販売 link comes in M15.

- If a custom object 「注文書」 already exists from earlier testing, migrate it into this model and remove the old one.
- **Order** (standard object, API `Order`): 注文番号 (text, unique, external ID — key to match 楽楽販売),
  取引先 (lookup Account, required), 商談 (lookup Opportunity), 注文日, 納期, 状態 picklist
  (受付 / 処理中 / 完了 / キャンセル), 小計（税抜）, 消費税, 合計（税込）, 注文書 PDF (attachment, required on 受付→処理中).
- **Order Line / 明細** (master-detail to Order): 品目, 数量, 単価, 税率 (10% / 8% 軽減), 金額 = 数量 × 単価.
- Totals follow the Japanese qualified invoice rules (インボイス制度): sum line amounts **per tax rate**,
  calculate tax once per rate, rounding rule per tenant setting (切り捨て default / 四捨五入 / 切り上げ).
  Show the per-rate breakdown (10%対象 / 8%対象) on the order page.
- Opportunity and Account pages show the related orders; Opportunity shows 受注合計.
- Lock lines when 状態 = 完了 or キャンセル (only admins can unlock).
- Tests: rounding modes, mixed tax rates, totals after line edit/delete, unique 注文番号, lock rule.

#### M9 — CSV import / export (full spec §6) + Salesforce migration

- **Import** for every object (standard + custom):
  1. choose file → 2) map CSV columns to fields (auto-suggest by label, save the mapping per object) →
  2. dry run: counts of new / update / error rows → 4) import → result + **error rows as a CSV**.
- Encoding: UTF-8 (with or without BOM) and **Shift_JIS**, detected automatically; show the detected encoding.
- Modes: insert / update / upsert. Duplicate matching key: External ID field, email, or a chosen unique field.
- Lookups by external ID (e.g. Contact's 取引先 matched by the account's 外部ID).
- Size: up to **100,000 rows** per import, processed in background chunks (BullMQ) with progress; resumable.
- Validation uses the same RecordsService rules (required, types, unique, permissions, FLS).
- **Export**: all records or the current filter; choose columns and order (save as a template);
  encoding UTF-8 (BOM) or Shift_JIS; no row limit (stream / split files).
- **Scheduled jobs**: daily import from / export to a configured location at a set time (Asia/Tokyo);
  storage behind StorageService (local now, S3 in production).
- **Permissions and log**: a profile permission 「CSVインポート」「CSVエクスポート」; every import/export
  is written to the audit log (who, when, object, row counts, file name).
- **Salesforce migration tool**: store the Salesforce Id in an external ID field 「Salesforce ID」 on each object;
  import order Account → Contact → Opportunity → Order → Order Line keeps relationships.
  Reconciliation report: record counts and amount totals per object (Salesforce vs NovaCRM).
  Spec §9: run the full migration rehearsal **twice** before go-live — with fake/anonymised data in dev.
- Tests: Shift_JIS with 「髙」「﨑」 and half-width kana, 100,000 rows, upsert by external ID,
  lookups by external ID, error CSV, permissions, audit log.

#### M10 — Security and audit (spec §7)

- **2FA required** for every user: TOTP authenticator app (+ recovery codes). Admin can reset a user's 2FA.
  Optional later: email one-time code.
- **Audit logs** (read-only, admin screen, CSV export):
  login history (success/failure, IP, user agent), setup changes (objects, fields, permissions, users,
  approval/flow definitions), data export/import, record deletes.
- Session policy: idle timeout (tenant setting, default 2 h), sign out all sessions.
- Password policy settings (length, complexity, lockout already in M2-B).
- Encryption at rest: confirm DB/storage encryption settings for production (M13); encrypted text fields already in M4.
- Tests: 2FA enrolment and login, recovery code, lockout, audit entries for each event type.

#### M11 — Approval process (承認申請)

Spec §4: required in Stage 1 because the current business uses approval processes.

- First collect the real list (spec §10 No.6): submitter, approvers, number of steps per process. Build a generic engine.
- User field 「マネージャー」 (lookup User) for manager-based approval.
- **Approval process definition** (Setup, per object): name, entry criteria (filter engine from M6-E),
  initial submitter (owner / any user with edit), steps in order — each step: approver
  (specific user / user's manager / any member of a role / queue), step criteria (skip if not met),
  approve-all or first-response for multi-approver steps; final approval / rejection actions
  (update a field, e.g. 状態 = 承認済み; send notification); record lock while pending.
- **Runtime**: 「承認申請」 button on the record, approve / reject with comment, recall by submitter,
  approval history related list, 「承認待ち」 list on Home for approvers, in-app notification + email.
- Locked records: only approvers and admins can edit while pending.
- Email: add an EmailService (SMTP in dev with Mailpit in Docker, Amazon SES later). Templates ja/en.
- Tests: multi-step, manager approver, criteria skip, reject, recall, lock, history, permissions.

#### M12 — Flow automation (フロー)

Spec §4: the current Salesforce org uses more than 5 flows; they cannot be migrated automatically.

- First make the inventory of current flows with the Japanese side; delete unused ones, merge duplicates (spec §9).
- **Flow definition** (Setup): trigger = record created / updated / created-or-updated / deleted, or schedule
  (daily/weekly at a time, Asia/Tokyo), or 「承認」 events; entry conditions (filter engine; "only when the
  condition changes to true"); actions in order:
  update fields on the record, update the parent record, create a record (with field values / formulas),
  create a ToDo, send email (template), in-app notification, call an outgoing webhook (HTTPS, signed).
  Simple decision branch (if / else) is enough; no loops in this milestone.
- Runs after the record save, in a background job, with retries; loop guard (max depth 5).
- **Flow run log**: each run with status, duration, error; admin can re-run a failed run.
- Activate / deactivate, versioning (edit creates a new version; running jobs keep their version).
- Tests: each trigger and action, conditions "changed to true", loop guard, failure + retry, permissions.

#### M13 — Production on AWS Tokyo + go-live of Stage 1

- Infrastructure as code (Terraform): ECS Fargate (api, web, worker), Aurora PostgreSQL (encrypted, Multi-AZ),
  ElastiCache Redis, S3 (attachments, CSV, encrypted), CloudFront, SES, Secrets Manager, CloudWatch.
- Backups: daily, keep 30 days, copy to Osaka; written and tested restore procedure (RTO 8 h, RPO 1 day).
- Separate AWS accounts or VPCs for dev/staging/production; production access only from Japan-based staff.
- Monitoring and alerts; performance check (3 s screen target) with production-like volume.
- Salesforce migration: final run in production by Japan-based staff using the M9 tool; reconciliation sign-off.
- Run NovaCRM and Salesforce in parallel for at least 1 month (spec §8). Acceptance test (受入テスト) checklist.

### Stage 2 — integrations and automation

#### M14 — Integration framework + Sansan

- Integration settings screen: credentials stored encrypted (Secrets Manager in prod), enable/disable, test connection.
- Generic sync job runner (BullMQ repeatable jobs), rate limiter per service, retries with backoff,
  sync log per run (fetched / created / updated / skipped / errors), error notification to admins.
- **Sansan** (business cards → Account, Contact): every hour fetch only cards changed since the last run
  (Open API: max 10 requests/second, max 300 items per request — respect both).
  Match existing data: company name (normalised: 株式会社 / (株) / full-width/half-width) and email.
  New company → Account; new person → Contact. Possible duplicates → a review queue instead of auto-merge.
  No delete notification API: run a full reconciliation monthly and flag cards that disappeared.
- Tests with a mock Sansan server: incremental fetch, rate limits, matching rules, review queue, monthly reconcile.

#### M15 — 楽楽販売 ↔ Order

- API link (requires the API連携オプション contract): max **20 requests per minute per account**.
- Direction and field mapping are decided in 要件定義; build mapping as configuration, matched by 注文番号.
- Large volumes: CSV with 自動処理付きCSV取込 (max 5,000 rows per file) — split files automatically.
- Note from the spec: data written by API does **not** run 楽楽販売's own automation; use CSV when it must.
- Sync log and conflict rule (which side wins per field). Tests with a mock server.

#### M16 — TKC (FXクラウド) CSV + scheduled CSV

- Export sales and payments as journal entries (仕訳) CSV in the format of the confirmed TKC product.
- Mapping tables for 勘定科目 and 税区分 (set together with the accounting firm), per tenant.
- Daily scheduled export (M9 scheduler); export history; re-export of a period.
- API link only after TKC's review and contracts (秘密保持契約, API利用契約) — keep a TODO.

### Stage 3 — Field Service (own build, spec §5)

#### M17 — Field Service

- Objects: 設備 (Asset: customer, model, serial no., install date), 作業指示 (Work Order: account, contact,
  asset, work content, assignee, scheduled start/end, status), 作業報告 (Work Report: results, parts used,
  photos, customer signature, time spent).
- 予定表: dispatcher calendar (day/week, one column per technician), drag & drop to assign/reschedule,
  conflict warning.
- Mobile (PWA): today's jobs, map link, customer info, photo upload, signature pad.
- **Offline for 作業報告 only**: write the report without network (IndexedDB), sync when online,
  conflict handling, clear 「未送信」 status.
- 作業報告書 PDF (Japanese fonts) generated and emailed to the customer.
- Not included (spec): AI dispatch and route optimisation.
- Tests: offline create → sync, signature in PDF, calendar conflicts, permissions.

---

## 3. Open questions to confirm with the Japanese side (from spec §10)

| No. | Question                                                              | Needed before |
| --- | --------------------------------------------------------------------- | ------------- |
| 6   | List of current flows and approval steps (submitter, approver, steps) | M11, M12      |
| 7   | Exact TKC product (FX2クラウド / FX4クラウド …) and CSV format        | M16           |
| 8   | Sansan contract and Open API key                                      | M14           |
| —   | 楽楽販売 API連携オプション contract, field mapping and sync direction | M15           |
| 9   | Number of field workers; places without network                       | M17           |
| —   | Tax rounding rule used today (切り捨て / 四捨五入 / 切り上げ)         | M8            |
| —   | Which Salesforce objects, fields and records are migrated             | M9            |
