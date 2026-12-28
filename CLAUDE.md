# CLAUDE.md — NovaCRM

This file tells Claude Code how to work on this repository. Read it fully before making changes.

## 1. Project in one paragraph

NovaCRM is a Salesforce-style, **metadata-driven, multi-tenant CRM** for Japanese business customers.
Admins create **custom objects** and **custom fields** (24 field types) from a setup UI, without code.
Records, forms, list views, detail pages, reports and APIs are generated at runtime from metadata.
A clickable UI prototype already exists and is the source of truth for screens and behaviour (see §11).

## 2. How to talk to the developer

- **Explain, plan and summarize in Burmese (Myanmar language).** The developer reads Burmese only.
- Write **code, code comments, commit messages, file names and technical docs in English**.
- The product UI supports **Japanese (default) and English only**. Never add Burmese text to the product.
- Before a large change, show a short plan in Burmese and wait for approval.
- After each task, say in Burmese: what changed, how to run/test it, and what is next.
- The developer is new to Node.js, Docker and Git: give exact commands for Windows (PowerShell / VS Code terminal).

## 3. Tech stack (do not change without asking)

| Area | Choice |
|---|---|
| Runtime | Node.js **26 LTS** |
| Language | TypeScript (`strict: true`) everywhere |
| Monorepo | npm workspaces: `apps/api`, `apps/web`, `packages/shared` |
| Backend | NestJS (REST first; GraphQL later) |
| Frontend | Next.js (App Router) + React + Tailwind CSS + shadcn/ui |
| Database | PostgreSQL 17 (Docker locally) |
| DB access | Kysely (type-safe SQL builder, works with dynamic fields) + Kysely migrations |
| Cache / jobs | Redis + BullMQ |
| Auth | Email + password first (argon2 hashing, httpOnly cookie sessions); SSO (SAML/OIDC) later |
| i18n | `next-intl` with `ja` and `en` message files |
| Validation | zod (shared schemas in `packages/shared`) |
| Drag & drop | @dnd-kit (core, sortable, utilities) |
| Charts | Recharts (reports, dashboards and home only, lazy loaded with `next/dynamic`) |
| Tests | Vitest (unit), Playwright (e2e) |
| Lint/format | ESLint + Prettier |

## 4. Repository layout

```
apps/
  api/            NestJS app (port 4000)
    src/modules/  auth, tenants, users, metadata (objects/fields/layouts), records, navigation,
                  permissions, reports, dashboards, activities, history
  web/            Next.js app (port 3000)
    app/[locale]/ ja | en routes
    messages/     ja.json, en.json
packages/
  shared/         field-type registry, zod schemas, formula engine, shared types
docker-compose.yml  postgres + redis for local development
.env.example        copy to .env (never commit .env)
```

## 5. Data architecture

### 5.1 Multi-tenancy
- Every table has `tenant_id uuid not null`.
- Enable PostgreSQL **Row-Level Security** on all tenant tables; the API sets `SET LOCAL app.tenant_id = '<id>'` inside each request transaction.
- Never query without a tenant context. Add a test that proves tenant A cannot read tenant B.

### 5.2 Metadata tables
- `object_definitions` — api_name (custom ends in `__c`), label_ja, label_en, plural_ja, plural_en, description, is_custom, record_name_label_ja/en, record_name_type (`text` | `auto_number`), auto_number_format, auto_number_next, allow_reports, allow_activities, track_field_history, allow_chatter, allow_sharing, allow_bulk_api, allow_streaming_api, deployment_status (`in_development` | `deployed`), allow_search, notes_and_attachments, has_tab, help_type, help_url, color.
- `field_definitions` — object_id, api_name (custom ends in `__c`), label_ja, label_en, type, is_custom, required, unique, case_sensitive, external_id, default_value, length, decimal_places, visible_lines, description, help_text, track_history, sort_order, in_layout, is_name_field, system_column (§12 6-B), and a `config jsonb` for type-specific settings (see §6).
  Every object has exactly one record-name field (`is_name_field`, api_name `Name`, maps to `records.name`); the database refuses to delete it, unflag it or remove it from a page layout (deleting the whole object still cascades).
  `is_custom` is checked with `right(api_name, 3) = '__c'` — never `LIKE '%__c'` (`_` is a wildcard).
- `picklist_values`, `page_layouts` (+ `page_layout_items`), `profiles`, `object_permissions` (read/create/edit/delete), `field_permissions` (visible/read_only), `users`, `roles`.

### 5.3 Record storage
- One table `records`: `id uuid (v7)`, `tenant_id`, `object_id`, `name text`, `owner_id`, `data jsonb`, `created_by`, `created_at`, `updated_by`, `updated_at`, `is_deleted`.
- Field values live in `data` keyed by field api_name.
- Add a GIN index on `data`. When a field is marked Unique or External ID, create a **partial unique expression index** for it (case-insensitive unless Case Sensitive is on).
- Lookup / Master-Detail values store the related record id.
- Support tables: `record_history` (field, old, new, user, time), `notes`, `attachments` (metadata; the
  content is in `StorageService`), `activities` (ToDos and events, §12 6-D).

### 5.4 Rules
- All writes go through `RecordsService`, which: checks object permission → checks field-level security → validates by field type → assigns auto numbers → saves → writes history → recalculates roll-ups on the parent.
- Field-level security and object permissions are enforced **in the API**, not only in the UI.
- Picklist and multi-select picklist values are stored in `records.data` by their **`picklist_values.api_name`**, never by their label. Labels (ja/en) are display-only and may be renamed at any time without touching records.
- Schema changes to metadata must never require a code deploy.

## 6. Field types (all 24 — match Salesforce)

Keep the registry in `packages/shared/src/field-types.ts`. Each type defines: storage shape, zod validator, UI input component, display formatter, allowed options.

| Type key | Salesforce name | Key options / rules |
|---|---|---|
| `auto_number` | Auto Number | display format e.g. `A-{0000}`, `{YYYY}{MM}{DD}` tokens, starting number, generate for existing records, external ID; read-only |
| `formula` | Formula | return type (checkbox, currency, date, datetime, number, percent, text, time), decimal places, blank handling (zero/blank); read-only |
| `roll_up_summary` | Roll-Up Summary | only on the **master** of a master-detail; COUNT / SUM / MIN / MAX of a child numeric field; read-only |
| `lookup` | Lookup Relationship | related object, related list label, on delete: clear value **or** restrict delete |
| `master_detail` | Master-Detail Relationship | custom objects only, max 2 per object, always required, cascade delete, sharing (read only / read-write), allow reparenting |
| `external_lookup` | External Lookup Relationship | show in the type list but disabled ("requires external object") |
| `checkbox` | Checkbox | default checked / unchecked |
| `currency` | Currency | length + decimal places ≤ 18, JPY default 0 decimals |
| `date` | Date | |
| `datetime` | Date/Time | |
| `email` | Email | format check, unique, external ID |
| `geolocation` | Geolocation | latitude −90..90, longitude −180..180, notation decimal / degrees-minutes-seconds |
| `number` | Number | length + decimal places ≤ 18, unique, external ID |
| `percent` | Percent | length + decimal places ≤ 18 |
| `phone` | Phone | |
| `picklist` | Picklist | values (one per line), first value as default, sort alphabetically, restrict to defined values |
| `multi_picklist` | Picklist (Multi-Select) | same as picklist + visible lines; stored as string array |
| `text` | Text | length 1–255, unique (+ case sensitive), external ID |
| `text_area` | Text Area | max 255 |
| `long_text_area` | Text Area (Long) | length up to 131,072, visible lines |
| `rich_text_area` | Text Area (Rich) | length up to 131,072, visible lines, sanitize HTML on save |
| `encrypted_text` | Text (Encrypted) | max 175, encrypt at rest (AES-256-GCM, key from env), mask type: all / last four clear / credit card, mask char `*` or `X` |
| `time` | Time | |
| `url` | URL | format check, shown as link |

Common options on every editable type: label (ja/en), API name, description, help text, required, default value (where valid), track history.

### 6.1 New Custom Field wizard (4 steps, like Salesforce)
1. Choose data type (show all 24; disabled types explain why).
2. Enter details (options from the table above).
3. Field-level security per profile (Visible / Read-Only).
4. Add to page layouts.

### 6.2 Formula engine
- Lives in `packages/shared/src/formula/` as tokenizer → parser → AST → evaluator.
- **Never use `eval` or `new Function`** (the prototype did; production must not).
- Functions: IF, AND, OR, NOT, ROUND, ABS, MAX, MIN, MOD, FLOOR, CEILING, TODAY, NOW, TEXT, VALUE, LEN, UPPER, LOWER, LEFT, RIGHT, CONTAINS, ISBLANK, BLANKVALUE, ISPICKVAL, YEAR, MONTH, DAY.
- Operators: `+ - * / & = <> < > <= >= && ||`. Field references by API name.
- "Check Syntax" returns a clear error with position. Detect circular references.
- Full unit tests for every function and operator.

## 7. New Custom Object settings (match Salesforce)

Custom Object Information (label, plural label, object name, description, context-sensitive help) ·
Record Name label + data type (Text / Auto Number + display format + starting number) ·
Optional Features (Allow Reports, Allow Activities, Track Field History, Allow in Chatter Groups) ·
Object Classification (Allow Sharing, Allow Bulk API Access, Allow Streaming API Access) ·
Deployment Status (In Development — admins only / Deployed) ·
Search Status (Allow Search) ·
Creation options (Notes & Attachments related list, create tab).

Each setting must have a real effect, e.g. In Development hides the tab from non-admins, Allow Search controls global search, Track Field History writes `record_history`.

## 8. Standard objects (seed data)

Account (取引先), Contact (取引先責任者; lookup to Account), Lead (リード), Opportunity (商談; lookup to Account, Stage picklist 見込み→評価→提案→交渉→成約/失注, Amount, Probability, Close Date).
Profiles: System Administrator, Standard User, Read Only.

## 9. Local development

```powershell
docker compose up -d        # start PostgreSQL + Redis
npm install                 # install all workspace packages
npm run db:migrate          # run migrations
npm run db:seed             # demo tenant, users, standard objects, sample data
npm run dev                 # api on http://localhost:4000, web on http://localhost:3000
npm test                    # unit tests
npm run test:db             # API + PostgreSQL tests (Redis too)
npm run test:perf           # performance checks (roll-ups with 1,000 details; limits x3 on CI)
npm run test:e2e            # Playwright: resets the E2E database first (see below)
npm run db:e2e:reset        # drop + create + migrate + seed the E2E database only
npm run dev:cleanup-e2e     # dry run: lists E2E leftovers in the dev database; add -- --delete to delete
```
Demo login after seeding: `admin@example.co.jp` / `demo1234` (local only).

**E2E isolation.** Playwright never uses the development database or servers. It uses its own
database (`DATABASE_URL_E2E`, default `novacrm_e2e`), Redis database 1 (`REDIS_URL_E2E`), job
prefix `novacrm-e2e`, an API on :4100 (built into `apps/api/dist-e2e`) and a web server on :3100
(build folder `apps/web/.next-e2e`), so `npm run dev` can keep running. `db:e2e:reset` refuses
unless the database name ends with `_e2e` and the host is localhost / 127.0.0.1
(`apps/api/src/config/e2e-env.ts`). Specs import `test` from `e2e/support/fixtures.ts` and register
what they create with the `cleanup` fixture (deleted after each test, also on failure); tabs may be
in the 「さらに表示」 menu, so use `openTab()` / `findTab()` / `expectNoTab()` from `e2e/support/nav.ts`.
Name E2E objects and fields `E2E_…` (what `dev:cleanup-e2e` looks for).
`apps/web/next-env.d.ts` is generated (`npm run typecheck` runs `next typegen`), not committed.

## 10. Working rules for Claude Code

- Work in small steps; one feature per branch and pull request. Run lint, type-check and tests before saying a task is done.
- Every metadata or record feature needs tests (unit for logic, at least one e2e for the main flow).
- Never commit secrets. Keep `.env.example` updated when adding a variable.
- `ENCRYPTION_KEY` (Text (Encrypted) fields): never put a real value in Git (`.env.example` keeps it
  empty). Each environment (local, Render, AWS) has its own key in its environment variables, and
  it must be backed up: a lost or changed key makes stored encrypted values unreadable forever.
- Migrations are forward-only; never edit a migration that has been merged.
- Use parameterized queries only; never build SQL from user input strings.
- All UI text goes through i18n (`ja.json` and `en.json` together); no hard-coded strings.
- Dates are stored in UTC and shown in `Asia/Tokyo` by default; currency defaults to JPY.
- Ask before adding a new dependency or changing the stack.
- Backlog (tooling): remove the `overrides` in the root `package.json` when these plugins (used by
  `eslint-config-next`) officially support ESLint 10 (`npm view <plugin> peerDependencies.eslint`):
  `eslint-plugin-import`, `eslint-plugin-jsx-a11y`, `eslint-plugin-react`. Until then `overrides` only
  tells npm to accept our ESLint 10 (without it `npm ls` reports `ELSPROBLEMS`).
- **Rules from the customer's spec** (仕様書, Dec 22, 2026; `docs/ROADMAP_SPEC_ADDITIONS.md` §1), for every milestone:
  - **Data location:** production data in Japan (AWS Tokyo), backups in Osaka.
  - **Personal data and overseas developers (APPI 越境移転):** developers outside Japan must **never**
    connect to production or use production data. Development and test environments use **fake data only**.
    Never write code, scripts or docs that copy production data to a developer machine.
  - **Own design:** do not copy Salesforce logos, icons, screens or product names into the UI. Use NovaCRM's
    own design system; Salesforce terms only in internal docs, for comparison. This rule wins over
    "Salesforce-style", "match Salesforce" and "Lightning-like" elsewhere in this file: they describe
    behaviour, not a look to copy.
  - **Scope control** (the biggest risk): each milestone has a fixed scope. New ideas go to a backlog list in
    this file and are decided at the next milestone, never added mid-milestone.
  - **Targets:** screen shown within 3 seconds; 2FA required; encryption in transit and at rest; daily
    backup kept 30 days; recovery within 8 hours to the previous day's state.

## 11. UI reference (prototype)

Design canvas with the clickable prototype ("A · Clickable prototype (JA/EN)"): https://claude.ai/artifact/6QqdnAnSrCcWT13M7rEj8S
Style: "Enterprise Classic" (Salesforce Lightning-like), primary color `#0B5CAB`, fonts Inter + Noto Sans JP.
Screens: Login · Home dashboard · List (table + Kanban for Opportunity) · Record detail (highlights, stage path, related lists, field history, notes, activity) · Create/Edit modal · Reports (group-by summary) · Setup: Object Manager (Details / Fields & Relationships / Page Layout), New Custom Object, New Custom Field wizard, Field detail, Users, Roles & Permissions, Navigation · Header: global search, JA/EN switch, "view as profile".
Built: Setup is in the header's ⚙ menu (admins only, `components/setup-menu.tsx`), not a tab. The main
tabs stay on one line: `fitNavTabs()` (`apps/web/lib/nav-overflow.ts`) decides which fit, the rest go
into 「さらに表示」; the current page's tab is always in the bar; phones show ホーム + 「さらに表示」.
Its `reservedWidth` keeps room at the right end for the ✏️ button (personal navigation, §12 6-A).

## 12. Build order (milestones)

1. Monorepo setup, Docker, lint/test tooling, CI on GitHub Actions.
2. Auth, tenants, users, profiles, RLS.
3. Metadata engine: objects + the 24 field types + validation + layouts + FLS.
   - Note (from M2-D): `object_definitions` already exists with its core columns, and
     `provisionTenant()` (`apps/api/src/modules/tenants/provision-tenant.ts`) creates the
     standard profiles, standard objects and default object permissions. Add the remaining
     object columns with a **new** migration. Whenever a custom object is created, insert a
     default `object_permissions` row for **every profile** of the tenant in the same
     transaction — call `grantDefaultObjectPermissions()` (admin: all · Standard User:
     read/create/edit · Read Only: read · other profiles: none). Check access with
     `PermissionService`, and add field-level security (`field_permissions`) there.
4. Records API + dynamic UI (list, detail, form) for standard and custom objects.
   - Note (from M3-A): decide here how **Owner, CreatedBy and LastModifiedBy** appear as
     **system fields** (backed by `records.owner_id`, `created_by`, `updated_by` and their
     timestamps; shown in layouts, list views, reports and FLS like other fields, but not
     editable by admins). Done in 6-B: see the notes there.
   - TODO (from M3-B): **deleting an object that has records** — the Object Manager UI must
     ask the admin to type the object's name to confirm (like Salesforce), and the API must
     decide what happens to its `records` (cascade or refuse). `DELETE /metadata/objects/:apiName`
     today only refuses standard objects and objects referenced by other objects' fields.
   - TODO (from M3-B): **changing the Record Name type of an object that has records**
     (`PATCH /metadata/objects/:apiName` with `recordNameType`). Text → Auto Number must number
     the existing records (from the starting number, in created order) and Auto Number → Text
     must keep their current names; changing the starting number must not create duplicates.
     Today the API only updates the metadata (there are no records yet).
   - Done in M4-B (API): **inactive picklist values** (`picklist_values.is_active = false`, set when
     an admin removes a value) must not be offered on new records but must still display on
     existing records. Re-adding a value with the same api_name (trim, any case) reactivates the row.
   - Note (from M4-A): the `records` table exists (migration `0008_records.ts`). Low-level writes
     are in `apps/api/src/modules/records/record-store.ts`: `insertRecords()` locks the object row
     `FOR KEY SHARE`, generates the record name (Auto Number) and every custom `auto_number` field
     (`auto-number.ts`, counters taken with `UPDATE ... RETURNING`, so parallel creates never share
     a number) and maps a unique-index violation to 409 `RECORD_DUPLICATE_VALUE`. RecordsService
     must build on it (permissions, FLS and validation by type are its job). Record **updates**
     must also lock the object row `FOR KEY SHARE` (never `FOR SHARE`: two creates would deadlock
     on the counter), so field changes (which lock it `FOR UPDATE`) wait for them. There is no
     `updated_at` trigger on `records`: RecordsService sets `updated_at` / `updated_by`.
   - Note (from M4-A): Unique / External ID indexes (`records_uq_<field id hex>`) are created and
     dropped by the trigger `field_definitions_sync_unique_index` (also on cascade deletes); when
     stored values are already duplicated, the field API answers 409 `FIELD_DUPLICATE_VALUES`.
     Deleted records (`is_deleted`) and blank values never count as duplicates. Deleting a field
     removes its key from `records.data`; shrinking the `length` of text / long / rich text below
     a stored value answers 409 `FIELD_LENGTH_BELOW_DATA`.
   - Done in M4-B: `encrypted_text` length shrink is checked against the decrypted values.
     TODO (from M4-A): changing an object's or field's
     **starting number** while records exist can produce numbers that were already used.
   - Note (from M3-D): the formula engine is in `packages/shared/src/formula/`
     (`checkFormula()` = full check, `evaluateFormula()` / `evaluateCheckedFormula()` = value for a
     record). Use the evaluator for formula fields of records; build `FormulaFieldMeta` with
     `toFormulaFieldMeta()` (`apps/api/src/modules/metadata/formula-metadata.ts`). Percent fields are
     stored as shown (10 = 10%) and read as 0.1 inside formulas (Salesforce).
   - TODO (from M3-D): changing a formula field's **return type** (PATCH) does not re-check the
     other formulas that use it; re-check them (and refuse the change if one breaks).
   - Done in M4-B (API) and M4-C (UI): records endpoints answer 404 to non-admins for In
     Development objects, and the tab is hidden from them (admins see a 開発中 badge). **Deployment Status must have a real effect** (§7). While an object's
     `deployment_status = 'in_development'`, only admin profiles may see its tab in the main
     navigation and open its list / record pages; enforce it in the API too (records endpoints
     answer 404/403 to non-admins), not only by hiding the tab. `has_tab = false` hides the tab
     for everyone.
   - Note (from M3-E): the Object Manager UI is in `apps/web/components/setup/objects/`
     (form ↔ API body helpers in `apps/web/lib/object-form.ts`, layout helpers in
     `apps/web/lib/page-layout.ts`). `formatAutoNumber()` in `packages/shared` gives the
     display value of an auto number (date tokens in Asia/Tokyo): use it for record names.
     `useUnsavedChangesGuard()` (`apps/web/lib/use-unsaved-changes.ts`) asks before leaving a
     page with unsaved changes; reuse it for record forms.
   - Note (from M3-F): the New Custom Field wizard and field pages are in
     `apps/web/components/setup/fields/`; form ↔ API body helpers, type availability and
     client-side checks (same zod schemas as the API) are in `apps/web/lib/field-form.ts`.
     `ObjectDetail.childRelationships` lists the lookup / master-detail fields pointing at an
     object (use it for related lists). The default FLS rule is `defaultFieldPermissionFor()`
     in `packages/shared` (used by the API and the wizard).
   - Note (from M4-B): the records API is in `apps/api/src/modules/records/` (`records.service.ts`,
     list query in `record-query.ts`). Value rules, display values and masks are shared in
     `packages/shared/src/records.ts` (`validateFieldValue()`, `formatFieldValue()`,
     `defaultFieldValue()`): reuse them in the web forms. Number / Currency / Percent values are
     **canonical decimal strings** in `records.data` (exact to 18 digits; SQL casts `::numeric`),
     so the formula evaluator (M5) must read them as decimals. Record body:
     `{ data: { <FieldApiName>: value }, ownerId? }` (the record name is `Name`); responses give
     each visible field as `{ value, display }`. FLS applies to admins too; Setup lists all fields.
   - Note (from M4-B): Text (Encrypted) values use AES-256-GCM (`ENCRYPTION_KEY`, `field-crypto.ts`);
     only profiles with `profiles.view_encrypted_data` (System Administrator) read them in clear.
     TODO: add a "View Encrypted Data" checkbox to the Roles & Permissions (ロールと権限) screen
     and the profiles API. Rich text is sanitised with `sanitize-html` (`rich-text.ts`) before
     the length check.
   - Done in M5-A: saving a lookup / master-detail value locks the referenced records
     `FOR KEY SHARE`, so a delete under way is waited for and the reference is then refused.
   - Note (from M4-C): `GET /records/:object/describe` (`RecordObjectDescribe` in `packages/shared`)
     gives the caller's object permissions and every visible field (type, required, readOnly,
     help text, picklist values, lookup target, layout order, sortable) plus `listColumns`
     (`pickListColumns()`). Reuse it for the record form (M4-D) and detail page (M4-E).
     `GET /navigation/tabs` builds the main tabs. The list returns `totalCount`; text sorts use
     the ICU collation `ja-x-icu` (`TEXT_SORT_COLLATION`). List state (search, sort, cursor
     history for 前へ) is in the URL: `apps/web/lib/record-list.ts`.
     `/o/[object]/[id]` is a minimal record page until M4-E. Playwright runs 4 workers locally
     (one `next dev` server is the bottleneck).
   - Note (from M4-D): the Create/Edit modal is `components/records/form/record-form-dialog.tsx`
     (opened by 新規 / 編集 in the list and 編集 on the record page). One input per field type is
     registered in `FIELD_INPUTS` (`form/field-inputs.tsx`, `satisfies Record<FieldTypeKey, …>`;
     formula, roll-up and external lookup are `null` = not in the form). Form logic without
     React is in `apps/web/lib/record-form.ts`: start values (defaults / record values), form ↔
     API values, client checks with the shared `validateFieldValue()`, and the body (a new
     record sends every editable field, null when blank; an edit sends **only the changed
     fields**, null for a cleared value). Only **datetime** is converted (Asia/Tokyo input ↔
     UTC); date and time are never shifted. Number inputs are `type="text"` +
     `inputMode="decimal"` and normalise full-width digits and commas (`１２，０００` → `12000`).
     Inactive picklist values the record has stay selectable when editing, never on new
     records. Rich text uses TipTap (`@tiptap/react`, `pm`, `starter-kit`, `extension-link`);
     the API still sanitises the HTML. Japanese IME: an e2e test drives a composition through
     the Chromium DevTools protocol; the real-IME check is `docs/manual-tests/record-form-ime.md`.
     The owner is shown read-only in the form (6-B).
   - Note (from M4-E): the record page is `app/[locale]/(app)/o/[objectApiName]/[recordId]/page.tsx`
     with components in `components/records/detail/`; logic without React is in
     `apps/web/lib/record-detail.ts` (highlights = first 4 non-name layout fields, `isCustomField()`
     uses the describe's `isCustom` with the `__c` suffix as fallback, the Opportunity stage path).
     Stage path (Salesforce Path): clicking a step only selects it (「現在のフェーズに設定」 saves it);
     with nothing selected the button is 「フェーズを完了」. 成約 / 失注 (`ClosedWon` / `ClosedLost`)
     share one final step chosen in a dialog; a closed opportunity marks no earlier step complete.
     Rich text is shown as HTML sanitised again in the browser/server with `isomorphic-dompurify`
     (`lib/rich-text.ts`, same allow-list as the API; links get target="_blank" and
     rel="noopener noreferrer"; only http/https/mailto). A delete on the record page goes back to the
     list with a one-time message (`lib/flash-message.ts`, sessionStorage). Related lists, field
     history and notes: see M5-E.
   - Note (from M3-B): every API error has one shape,
     `{ code, message: { ja, en }, details }` (`ApiErrorBody` in `packages/shared`); invalid
     inputs are in `details.fields`. Keep it for the records API.
5. Relationships (lookup, master-detail, cascade/restrict), roll-ups, formula engine, auto numbers, history.
   - Note (from M5-A): delete rules are in `apps/api/src/modules/records/record-delete.ts`.
     `DELETE /records/:object/:id` answers **200** with `RecordDeleteResult` (cascade, cleared,
     `deleteBatchId`, `message {ja,en}`); 409 `RECORD_DELETE_RESTRICTED` (`details.blocking`) when a
     live record's lookup has `on_delete = restrict`. The record and its master-detail details (recursive
     CTE with a cycle guard; deeper than `MASTER_DETAIL_LIMITS.levels` = refused) are locked `FOR UPDATE`,
     `clear` lookups are emptied, then all are soft deleted with one `delete_batch_id` (+ `deleted_at`,
     `deleted_by`; migration `0010`, check constraint `records_deleted_state`): use it for undelete.
     Cascades need no delete permission on the detail objects (Salesforce). Only `is_deleted = false`
     records are ever counted. `GET .../delete-preview` gives the same counts without locking (the web
     delete dialog shows them and disables 削除 when blocked).
   - Note (from M5-A): `GET /records/:object/:id/related` (count + newest 5, `RELATED_LIST_PREVIEW_SIZE`)
     and `GET .../related/:childObject/:childField` (View All, list query params). A list is hidden when
     the child object is not readable or its relationship field is hidden by FLS. Types:
     `packages/shared/src/relationships.ts`. Its UI is M5-E.
   - Note (from M5-A): master-detail access follows the master (`PermissionService.masterAccess`, used by
     every records endpoint and the tabs): read on the master to read details; to create / edit / delete
     details, read (`sharing = read_only`) or edit (`read_write`) on the master, up the chain.
     Changing the master without `allow_reparenting` → 409 `RECORD_REPARENTING_NOT_ALLOWED`
     (`details.fields` keeps the field error, so forms show it under the field).
   - Note (from M5-A): a **required lookup must use `on_delete = restrict`** (`lookupOnDeleteIssues()`,
     API 400 `FIELD_LOOKUP_REQUIRED_RESTRICT`; the wizard disables "clear" when 必須 is ticked).
   - Note (from M5-B): roll-up values are **materialized** in the master's `records.data` (canonical
     decimal strings like number fields; COUNT / SUM `"0"` when empty, MIN / MAX no key), so lists sort
     and filter them (`::numeric`). `apps/api/src/modules/rollups/rollup-engine.ts`:
     `recalculateForDetailChanges()` runs in the request's transaction after every detail create /
     update (aggregated value or master changed = old and new master) / delete (cascade included),
     `initializeNewMasters()` on master create. Locking: master object row `FOR KEY SHARE` → definitions
     → master records `FOR NO KEY UPDATE` (id order) → aggregate in a new statement. A roll-up change
     does not touch the master's `updated_at` / `updated_by`. Details are found with the GIN index
     (`data @> {md: id}`); no extra index.
   - Note (from M5-B): roll-up config has **`relationship_field_id`** (the detail's master-detail field;
     auto-chosen when there is one, 400 `FIELD_ROLL_UP_RELATIONSHIP_REQUIRED` when two point at the same
     master; immutable). Deleting that master-detail field → 409 `FIELD_IN_USE` (`roll_up_relationship`).
     The wizard's 集計対象オブジェクト options are "Object — MD field" (`rollUpRelationships()`).
   - Note (from M5-B): creating a roll-up or changing its function / field queues a **BullMQ** job
     (`RollUpRecalcService`, queue `rollup-recalc`, prefix `BULLMQ_PREFIX`) after the commit
     (`TenantDbService.afterCommit()`); state in `field_definitions.recalc_status / recalc_generation /
     recalc_error / recalc_finished_at` (`FieldSummary.rollUpRecalc`; the field page shows 再計算中 and
     polls). Jobs of an older generation stop; the API re-queues unfinished ones at start
     (`rollup_pending_recalcs()`, SECURITY DEFINER). `POST /metadata/objects/:o/fields/:f/recalculate` (202).
     TODO: numeric **formula** fields as roll-up sources (M5 formula values), roll-up filter criteria,
     undelete must recalculate the masters.
   - Note (from M5-C): formula values are **computed when records are read** (never stored):
     `apps/api/src/modules/records/formula-values.ts` (`FormulaValues`, used by `toDetails()`, so
     list, detail, related lists and write responses all have them). Cross-object references use
     relationship names (custom `Account__c` → `Account__r`, standard `Account` stays `Account`,
     `relationshipNameOf()`), e.g. `Company__r.Owner__r.Name`, at most
     `FORMULA_MAX_RELATIONSHIP_DEPTH` = 5 levels **including** the levels of the formula fields used
     (`FieldPathResolver` in `packages/shared/src/formula/field-paths.ts`: resolution, depth, cycles
     across objects). The API loads only the metadata the formulas reach (`LoadedFormulaSchema` in
     `formula-metadata.ts`) and the parent records **one query per relationship level** for the
     whole page, in the request's RLS transaction, `is_deleted = false` (a deleted or missing parent
     is blank). **System mode** (decided): parent fields are read whatever the caller's object
     permissions / FLS; only the formula field's own FLS applies (the wizard warns about it).
     Responses: numbers as decimal strings, `display` by return type and decimals (round half up);
     a runtime error gives `{ value: null, display: '#Error!', error: { code, message } }` for that
     field only. TODAY() / NOW() use Asia/Tokyo. Formula columns are not sortable / filterable (list
     header tooltip). Deleting a field or object a formula reaches across a relationship → 409
     `FIELD_IN_USE` / `OBJECT_IN_USE` (`crossObjectFormulas()`, reference type `formula`).
     Insert Field picker: `GET /metadata/formula/fields/:objectApiName` (steps into lookups).
   - Backlog (from M5-C, not scheduled in a milestone yet unless noted):
     (a) **Done in 6-B:** Owner / CreatedBy / LastModifiedBy as standard User lookups (`Owner.Name`);
     (b) a **decimal library** so formulas compute with 18-digit precision (the evaluator uses JS
         numbers today: exact to about 15 significant digits); adding it is a new dependency (ask);
     (c) numeric **formula fields as roll-up sources** (see the M5-B TODO);
     (d) changing a formula field's **return type** must re-check the formulas that use it,
         on the same object and across relationships (see the M3-D TODO).
   - Note (from M5-D, **API only**; its UI is M5-E): field history is in `record-history.ts` (writes, inside the
     change's transaction) and `record-history.service.ts` (`GET /records/:object/:id/history`,
     `limit` 1–100 / `cursor`, newest first by `record_history.seq`). `insertRecords()` writes the
     "Created." row (`event = 'created'`, no field, `message {ja,en}`); updates write one row per
     tracked field whose value really changed; a delete that clears a lookup counts as a change of the
     record that held it. Display values are stored in ja **and** en as they were (labels renamed later do
     not change history). Long Text, Rich Text and Text (Encrypted) store **no values**
     (`valuesRecorded: false`, `HISTORY_WITHOUT_VALUES_TYPES`). Rows of FLS-hidden fields are left out.
     `record_history` is append-only for the app role; rows go only with their record or field (cascade):
     a soft delete, or turning off `track_history` / Track Field History, keeps them. The endpoint is 404
     while the object's setting is off.
   - Note (from M5-D): at most 20 tracked fields per object (`HISTORY_LIMITS`, 400 `FIELD_HISTORY_LIMIT`);
     formula, roll-up and auto number → 400 `FIELD_HISTORY_NOT_SUPPORTED` (`canTrackHistory()`).
   - Note (from M5-D): notes (`notes.service.ts`, title ≤ 80, plain-text body ≤ 32,000) and attachments
     (`attachments.service.ts`, ≤ 10 MB) need read on the record to list / download and **edit** on the
     record to add / change / delete; 404 while the object's `notes_and_attachments` is off. The describe
     has `trackFieldHistory` and `notesAndAttachments` for the UI.
   - Note (from M5-D): files are behind `StorageService` (`apps/api/src/storage/`; `LocalStorageService` in
     `STORAGE_DIR`, default `./storage`; E2E `storage-e2e`; DB tests a temp folder). Uploads are the only non-JSON
     requests: multipart field `file` + header `X-NovaCRM-Upload: 1` (CSRF, `JsonContentTypeMiddleware`).
     The route is `@ManualTransaction()` (no DB connection held while receiving): permission check → receive
     → save file → `TenantDbService.runAs()` checks again and inserts. The type is detected from the
     content (`content-type.ts`), the client's Content-Type is ignored; downloads are always
     `attachment` + `nosniff`. Files are deleted after the commit; files of soft-deleted records stay.
   - Note (from M5-D): the JSON body limit is 1 MB (`configureApp()` in `app.setup.ts`, used by `main.ts` and
     the DB tests).
   - Note (from M5-E): the record page order is details → system → related lists → メモ & 添付ファイル → 項目履歴
     (`components/records/detail/`: `related-list-card.tsx`, `notes-attachments-section.tsx`,
     `history-section.tsx`; logic in `lib/record-detail.ts` and `lib/record-extras.ts`). Activity is M6.
     「すべて表示」 is `/o/<object>/<id>/related/<child>/<field>`: the list view (`RecordListView`) with its
     `related` prop. `RecordCell` is the cell of every record table. 「+ 新規」 opens `RecordFormDialog` with
     `parent` (also sent when the field is not on the layout, `withParent()`) and is hidden when the
     relationship field is read-only by FLS (`canCreateRelated()`). Changes call `router.refresh()`, so
     roll-ups follow without a reload; notes / files keep client state instead (a late upload must not reset
     an open edit form). `experimental.proxyClientMaxBodySize` in `next.config.ts` must stay above
     `ATTACHMENT_LIMITS.maxBytes`. Standard lookups (`Contact.Account`) are always `clear`: their settings
     cannot be edited, so tests use a custom lookup for `restrict`.
   - Backlog (from M5-E): editing a note in the UI (the API has PATCH).
   - Backlog (from M5-D, not scheduled yet):
     (a) **virus scan** of attachments (when S3 is used);
     (b) **storage quota** per tenant;
     (c) **field history retention policy** (Salesforce: 18 months in the UI).
6. Reports, global search, activities, Kanban.
   - **6-A Personal navigation** (like Salesforce "Edit nav items"):
     - User: ✏️ button at the right end of the navigation bar opens 「ナビゲーション項目を編集」:
       reorder by drag & drop AND ↑↓ buttons (keyboard / phone), remove (✕), 「項目を追加」
       (objects the user can read that have a tab), RENAME an item for this user only
       (custom label, ja/en; empty = back to the object label), 「デフォルトに戻す」, キャンセル, 保存.
       Changes affect only this user.
     - Admin: 設定 > ナビゲーション — the tenant DEFAULT navigation (items + order), used by every
       user who has not personalized, and by 「デフォルトに戻す」. A switch
       「ユーザーによるナビゲーション項目の編集を許可」 (default ON). When OFF: no ✏️ button,
       everyone sees the default, saved personal settings are kept but ignored (back when
       switched ON).
     - Data: `nav_default_items` (tenant_id, object_id, sort_order) + a tenant setting for the
       switch, and `user_navigation_items` with a nullable `custom_label` column. RLS on all.
     - Since 6-G レポート and ダッシュボード are items too (see 6-G).
     - Rules: ホーム always first; removing a tab only hides it (URL and permissions unchanged);
       a temporary tab is shown while viewing a hidden object; objects without permission are
       hidden and restored when the permission returns; deleting an object cascades. A new custom
       object with "create tab" is appended to the default navigation AND to the end of
       personalized navigations.
     - Works with the one-line bar and the 「さらに表示」 overflow.
     - Tests (unit, DB, e2e): order / remove / add / reset, rename, admin default, switch OFF/ON,
       default used by non-personalized users, user and tenant isolation, permissions.
   - Note (from 6-A): API in `apps/api/src/modules/navigation/` (ordering rules without the database in
     `navigation-order.ts`). `GET /navigation/tabs` returns `Navigation` (`packages/shared/src/navigation.ts`):
     `tabs` = shown tabs in order, then the hidden ones (`hidden: true`), `editable` = the switch,
     `defaultTabs`. `PUT` saves, `DELETE` resets (403 `NAV_PERSONALIZATION_DISABLED` when OFF);
     `GET / PUT /navigation/default` is for admins. Objects a PUT does not mention keep their state.
   - Note (from 6-A): migration `0013`. `custom_label` is jsonb `{ ja, en }` (either may be null). The switch
     is `tenant_settings.allow_nav_personalization` (no row = ON; put other tenant settings there).
     Triggers on `object_definitions` append an object to `nav_default_items` when it gets a tab. Personal
     navigations get no row for it: an object without a row follows the default, after the user's own items.
   - Note (from 6-A): web: `components/navigation/` (`NavItemsEditor` with @dnd-kit, shared by the ✏️ dialog and
     `/setup/navigation`), logic in `lib/navigation-edit.ts`. e2e tests that personalize must create their
     own user (never the seeded ones).
   - **6-B System fields** (migration `0014`): every object has OwnerId, CreatedById, CreatedDate,
     LastModifiedById, LastModifiedDate (`SYSTEM_FIELDS` in `packages/shared/src/system-fields.ts`).
   - Note (from 6-B): they are `field_definitions` rows with **`system_column`** = the `records` column that
     holds the value; never written to `records.data` (read any field with `storedValue()`). New objects
     get them from `provisionSystemFields()`. The database refuses to delete them. The four audit fields are
     read-only for everyone (`isComputedField()`), cannot be tracked, and are not on default layouts.
   - Note (from 6-B): their lookups have `config.related_object = 'User'` and **no `related_object_id`**: User is a
     virtual object (no `object_definitions` row, `relatedObject` is null in the describe). Formulas read
     only `USER_FORMULA_FIELDS` (Name, Email): `Owner.Name`, `CreatedBy.Email`, `Account.Owner.Name`
     (`relationshipNameOf()` drops a standard field's final `Id`).
   - Note (from 6-B): the owner changes with `ownerId` or `data.OwnerId` (object edit permission + FLS; an active user of
     the tenant). The UI changes it only with 「所有者の変更」 (`change-owner-dialog.tsx`), never in the form.
     `owner` / `createdBy` / … of `RecordDetail` are null when FLS hides the field. A deactivated owner stays
     and is shown with 「(無効)」 / "(Inactive)" (`userRefDisplay()`).
   - Note (from 6-B): **a master-detail detail always has its master's owner** (`record-owner.ts`; with two masters, the
     oldest master-detail field). Synced on create, reparenting, a master's owner change (recursive, details
     locked `FOR UPDATE`) and deletion of the first master-detail field; `updated_at` of the details does not
     change. OwnerId is read-only there (`describe.ownerFollowsMaster`), 409 `RECORD_OWNER_FOLLOWS_MASTER`.
     `insertRecords()` does not do this (the caller gives the owner). Undelete must sync the owners again.
   - Note (from 6-B): `GET /users/lookup` (every signed-in user) returns only `{ id, name, secondary }` of active users
     (secondary = role, else the email's local part). Never add account data; `GET /users` stays admin-only.
   - Backlog (from 6-B): **change the owner of many records at once** in the list view (not done in 6-E).
   - **6-C Global search** (migration `0015`): header search box (`components/search/global-search.tsx`), results
     page `/search?q=`, 最近使ったデータ. API in `apps/api/src/modules/search/`: `GET /search/suggest` (8 records),
     `GET /search` (a section per object, `object` + `cursor` for more), `GET /search/recent`,
     `POST /records/:object/:id/viewed`. Rows are Name + `GLOBAL_SEARCH_FIELD_TYPES` (picklists by ja / en label).
   - Note (from 6-C): every search compares texts as **`normalizeSearchText()`** (`packages/shared/src/search.ts`: NFKC,
     lower case, katakana as hiragana; 「ー」 stays), the list view search too. Its SQL twin `search_normalize()` normalizes
     the stored values (a trigger keeps the index); a DB test compares the two. Change both together, with a
     migration that also rebuilds `record_search`.
   - Note (from 6-C): PostgreSQL never uses a trigram index under RLS (LIKE is not leakproof). So `record_search`
     (normalized texts, no grant for the app role) is read only through the `SECURITY DEFINER` function
     `search_records()`: tenant from `app.tenant_id` only (error when missing), fixed `search_path`, EXECUTE for
     `novacrm_app_rw` only, returns ids and ranks, **never texts**. Keep all of this when changing it. Words under 3
     characters have no trigrams and read the object's rows (about 140 ms with 10,000 records).
   - Note (from 6-C): the index does not know FLS. `matchVisibleFields()` checks every candidate again with the fields the
     caller can see; `SearchService` reads 3 times the needed candidates, then more until there are enough hits.
     `statement_timeout` is 2 s: 422 `SEARCH_TOO_BROAD`. A new searchable field type must be added to
     `GLOBAL_SEARCH_FIELD_TYPES` and to `record_search_content()` (new migration).
   - Note (from 6-C): **OpenSearch** (kuromoji) can later replace `search_records()` as the source of candidates;
     the RLS read and the FLS check in the API must stay.
   - Note (from 6-C): `recent_records` keeps 50 per user **and object** (since 6-E). Only the record page sends `viewed` (once per page view, from
     the browser): reading a record through the API or a prefetch does not count.
   - **6-D Activities** (migration `0016`): ToDos (`kind = task`) and 行動 (`kind = event`) in one table
     `activities`; API in `apps/api/src/modules/activities/`, web in `components/activities/`, logic without React in
     `apps/web/lib/activities.ts`. `GET /records/:object/:id/activities?section=upcoming|past`, `/activities`
     (POST / PATCH / DELETE, `PUT :id/completed`), `GET /activities/my-tasks` (home), `/activities/related-objects`.
   - Note (from 6-D): who sees an activity: read access to its 関連先 (`related_id`), else to its 名前 (`who_id`, Contact or
     Lead); with neither only its assignee, creator and admins. Hidden = 404. Objects with Allow Activities off
     count as unreadable: 404, and their activities appear nowhere (kept, back when it is turned on).
   - Note (from 6-D): profile permission 「活動の編集」 (`profiles.edit_activities`; admins always; Standard User on, Read Only
     off; ロールと権限 screen; `AuthMe.profile.editActivities`). Create: it + the access above. Change / delete: it +
     assignee, creator, admin or edit on the record. The assignee may always complete / reopen their ToDo.
     A new assignee must be active and able to read the record; an unchanged one is not checked again.
   - Note (from 6-D): the roll-up of a Contact's activities to its Account is **read** through `Contact.Account` (never
     stored), and is left out when the caller cannot read Contact or that field (FLS). Activities of an
     Opportunity do not roll up unless their 名前 is a contact of the account.
   - Note (from 6-D): all-day events store dates only, others instants. "Today" and the tenant's time zone come only from
     `tenantToday()` / `tenantTimeZone()` (`packages/shared/src/tenant-time.ts`; Asia/Tokyo now), also for
     TODAY() and auto number tokens. `date` columns of `activities` are selected as text (never `selectAll()`).
   - Note (from 6-D): notes are unchanged. On objects with activities they are in the panel's メモ tab and the section below
     shows 添付ファイル only (`NotesAttachmentsSection` `part`); without activities both are in one section.
   - Backlog (from 6-D): calendar view, reminders, recurring activities, activities in global search and reports.
   - **6-E List views, Kanban, inline edit, CSV** (migration `0017`: `list_views`, `list_view_columns`,
     `list_view_filters`, `user_list_view_state`, `profiles.export_data`). A view is `all`, `mine`, `recent` or an id
     (`?view=`). API: `/records/:object/list-views` (`PUT last` remembers the view and テーブル / かんばん per user),
     `GET /records/:object/kanban`, `GET /records/:object/export`. Web: `components/records/list/`, logic without React in
     `lib/list-view.ts` and `lib/kanban.ts`.
   - Note (from 6-E): the filter engine is shared: `packages/shared/src/filters.ts` (operators per type, value checks) and
     `filter-logic.ts` (`1 AND (2 OR 3)`; mixing AND / OR needs parentheses); its SQL is `records/filter-sql.ts`. Reports (6-F)
     must use it. Negative operators include blanks. Date/Time conditions are days in the tenant's time zone.
   - Done in 6-F: relative dates (今日, 今月, …), also in list views (see 6-F).
   - Note (from 6-E): everyone creates private views; only admins share (with everyone) and change shared ones. A view that
     filters by a deleted field is 要修正 (`needs_fix`), by a field hidden from the caller `no_access`: both show a
     message, **never the unfiltered list**. Hidden columns are just left out. Deleting a field warns with the views
     that use it (`GET /metadata/objects/:o/fields/:f/list-views`).
   - Note (from 6-E): Kanban groups by a picklist and sums a number field (Opportunity: Stage, Amount), 50 cards per
     column. Moving a card and inline edit are the normal record `PATCH`; a refused move goes back with its reason. Inline
     edit reuses `FIELD_INPUTS` (`isInlineEditable()`); long text, rich text and encrypted fields only in the form.
   - Note (from 6-E): CSV (`apps/api/src/common/csv.ts`, UTF-8 with BOM) has the view's columns and order, at most 10,000
     rows (more = 422 `EXPORT_TOO_MANY_ROWS`, never a partial file). Texts starting with `= + - @` Tab CR get a `'`,
     except numbers and phone values matching `^[+0-9\-\s()]+$`. It needs the profile permission
     **「データのエクスポート」** (`profiles.export_data`, `PermissionService.canExportData()`; admins always, Standard User on,
     Read Only off). **The report CSV export of 6-F must check the same permission and use the same `csvFile()`.**
   - Backlog (from 6-E): exports of more than 10,000 rows as a background job (BullMQ) with a notification when done.
   - **6-F Reports** (migration `0018`: `reports`, `report_columns`, `report_filters`, `report_groupings`,
     `report_summaries`, `tenant_settings.fiscal_year_start_month`). API in `apps/api/src/modules/reports/`
     (`report-query.ts` = the SQL), web in `components/reports/` and `/reports`, logic without React in
     `apps/web/lib/report.ts`, shared types and limits in `packages/shared/src/reports.ts` (`REPORT_LIMITS`).
   - Note (from 6-F): **relative dates** are stored as tokens (`THIS_MONTH`, `LAST_N_DAYS:30`) and become days when the
     query runs, only in `resolveDateRange()` (`relative-dates.ts`), with the `DateContext` of `loadDateContext()`
     (today in Asia/Tokyo + the fiscal year's first month, default April; 設定 > 会計年度, `/tenant-settings`).
     Weeks start on Monday; quarters follow the fiscal year.
   - Note (from 6-F): a report's main object is the **child**; `Amount` is its field, `parent.Industry` the parent's,
     `@childCount` (filter only) the number of children. `join = inner` (親と子) or `left` (有無を問わない: also parents
     without children). Parent numbers can be columns but are not summarized (they would count once per child);
     formula fields only as columns.
   - Note (from 6-F): totals and chart use all rows; at most 2,000 detail rows are shown and 2,000 groups allowed (422
     `REPORT_TOO_MANY_GROUPS`); 15 s statement timeout (422 `REPORT_TIMEOUT`). The chart shows the first grouping
     only (30 bars; donut 7 slices + その他). CSV = the detail rows, same rules and permission as 6-E.
   - Note (from 6-F): every object of the report must be readable and have Allow Reports on, else 404. A hidden column or
     summary is left out; a hidden filter / group is 409 `REPORT_NO_ACCESS`, a deleted one 409 `REPORT_NEEDS_FIX`,
     never an unfiltered result. Private reports: their owner only. 公開 reports: everyone runs and copies them, only
     admins create, change and delete them. `provision_sample_reports()` (SQL) gives every tenant the 4 samples.
   - Note (from 6-F): **RLS and indexes**: a cast such as `(data->>'X')::uuid` is not leakproof, so inside a correlated
     subquery PostgreSQL reads the whole `records` table once per row. Compute the id first (`offset 0`
     subquery, `typedExpr()`) or use an uncorrelated `in (select …)` (`filter-sql.ts`). When a perf test fails, look
     at `EXPLAIN ANALYZE` and the indexes before touching the limit.
   - Backlog (from 6-F): (a) **report folder sharing** (閲覧者 / 編集者 / 管理者); (b) **formula fields in report filters and
     groupings**; (c) **report subscriptions** (定期配信).
   - **6-G Dashboards and home** (migration `0019`: `dashboards`, `dashboard_components`, `user_home_settings`,
     `tenant_settings.default_dashboard_id`). API in `apps/api/src/modules/dashboards/`, shared types and limits in
     `packages/shared/src/dashboards.ts`; web in `components/dashboards/`, `components/home/`, `/dashboards`, `/home`,
     logic without React in `lib/dashboard.ts` and `lib/dashboard-grid.ts`.
   - Note (from 6-G): a dashboard always runs **as the viewer** (the UI says so). `GET /dashboards/:id/components/:componentId/run`
     answers for one component, so a deleted (409 `REPORT_NEEDS_FIX`) or forbidden (409 `REPORT_NO_ACCESS`) report
     only affects its own card. The browser runs at most 4 components at once (`RUN_CONCURRENCY`).
   - Note (from 6-G): results are cached **per user** for 5 minutes in Redis (`dashboard-cache.ts`); 「更新」 sends `refresh=1`, and
     「最終更新」 is the oldest result's time. An entry carries a permission stamp: when the user's permissions changed, all
     entries of the user are deleted. **A new kind of permission must be added to that stamp.** Tables with encrypted fields
     are never cached. Record changes do not clear the cache.
   - Note (from 6-G): public dashboards use only public reports; only admins create and change them. The default (home page) must be
     public and cannot be deleted or made private: 409 `DASHBOARD_IS_DEFAULT` (choose another default first).
     `GET /reports/:id/dashboards` feeds the warning before a report is deleted.
     `provision_sample_dashboard()` gives every tenant 営業ダッシュボード; 成約額 is this **fiscal** year.
   - Note (from 6-G): the grid has 12 columns; components fall up and never overlap (the API refuses overlaps). Everything the mouse
     does (@dnd-kit handle, resize corner) is also on the ✥ buttons for the keyboard. Every chart has an `aria-label` and
     「データを表示」 (its data as a table).
   - Note (from 6-G): navigation items have `item_type` (`object` | `reports` | `dashboards`; `NAV_PAGES`, API names `@reports`
     and `@dashboards`). Removing one only hides the tab; the page still opens.
   - Backlog (from 6-G): dashboard filters; goal values on KPI components; sharing dashboards with roles or groups.

**M7–M17** come from the customer's spec and replace the old plan for milestones 7 and 8
(source: `docs/ROADMAP_SPEC_ADDITIONS.md`; "spec §n" is a section of the 仕様書, not of this file).
Its §3 lists the open questions for the Japanese side and the milestone each one blocks: check it before
starting a milestone. Its §0 lists what M1–M6 already cover; row-level visibility per employee is **not needed** now.
Technology named below that is not in §3 of this file (Upstash, Mailpit, Terraform, …) still needs approval first.
"Note" lines in M7–M9 are ours, not from the spec.

### Stage 1 — needed before replacing Salesforce

7. **M7 — Demo deploy for the trial phase (試行 + 要件定義)**
   Spec §8: the trial must show the main business with realistic **fake** data and produce the list of missing functions.

   - Deploy to Render (API) + Neon (PostgreSQL) + Vercel (web) as planned; Redis on Render or Upstash.
   - Seed a realistic fake dataset: 300 accounts, 800 contacts, 500 opportunities, 200 orders, activities.
     Japanese company names, addresses, phone numbers — all fictional.
   - Demo users for each profile. A banner 「デモ環境 — 架空のデータです」.
   - Feedback form page (or link) so the Japanese side can list missing functions per screen.
   - Acceptance: the Japanese side can log in from Japan and walk through account → opportunity → report.
   - Note: the 200 orders need the Order object of M8, which does not exist in M7. Decide at the start of M7
     (proposal: seed everything else in M7 and add the orders with M8).

8. **M8 — Order (注文書) with line items and Japanese tax**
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
   - Note (checked Dec 28, 2026, local dev database, read only): a custom object **`Order__c` (注文書) exists** in the
     demo tenant. It was made in the UI, so it is not in the code, the seed or `novacrm_e2e`. It has 1 record and
     no notes, files, activities, history, list views or reports, and no other object's field points at it.
     It is in the default navigation and in one user's personal navigation. Its fields → the new `Order`:

     | `Order__c` | Now | New `Order` |
     |---|---|---|
     | `Name` | auto number `ORD-{000000}` (next: 2) | 注文番号 (text, unique, external ID): copy the value as it is |
     | `Account__c` 取引先 | **master-detail** to Account, reparenting off | 取引先: required **lookup** |
     | `Amount__c` Amount | number (18, 0), required | no direct target: does it include tax? (小計 / 合計 are calculated) |
     | `OwnerId`, audit fields | system fields | the same; keep owner, created by / date |
     | – | – | 商談, 注文日, 納期, 状態, 消費税, PDF, lines: no source, stay empty or get a default |

   - Note: the one record (`ORD-000001`, Amount 1200) has **no 取引先** (it is older than that field), but 取引先 is
     required on `Order`. Never guess an account. Proposal: it is test data, so do not migrate it; delete `Order__c`
     after the developer confirms. If it must be kept, the developer names the account, and the amount becomes
     one line (品目 「移行データ」, 数量 1) with a tax rate they choose.
   - Note: steps. (1) Check again (`Order__c` may have changed, also in the M7 demo database) and back up with
     `pg_dump`. (2) Create `Order` and its lines for new **and** existing tenants (`STANDARD_OBJECTS`,
     `standard-fields.ts`, `provisionTenant()`). (3) If records are kept, a one-off script with a dry run copies them
     in one transaction; compare counts and amounts. (4) Delete `Order__c` with `DELETE /metadata/objects/Order__c`: it
     cascades to **all its records**, layouts, permissions and navigation rows. Do not put (3) or (4) in a
     schema migration: it runs for every tenant, and another tenant may own a different `Order__c`.
   - Note: what changes with the new model. A master-detail order follows its account (access, owner, cascade
     delete); a lookup order has its own owner and permissions, and because the lookup is required it must use
     `on_delete = restrict` (M5-A), so an account with orders cannot be deleted. The `accountLookup()` helper in
     `standard-fields.ts` uses `clear`: do not reuse it as it is.
   - Note: to design first. The field API allows master-detail on **custom objects only**
     (`FIELD_MASTER_DETAIL_CUSTOM_ONLY`), so a standard Order Line must get it from provisioning; and 金額 cannot be a
     formula if a roll-up sums it (formula fields are not roll-up sources yet, M5-B TODO).

9. **M9 — CSV import / export (full spec §6) + Salesforce migration**
   - **Import** for every object (standard + custom):
     (1) choose file → (2) map CSV columns to fields (auto-suggest by label, save the mapping per object) →
     (3) dry run: counts of new / update / error rows → (4) import → result + **error rows as a CSV**.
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
   - Note: 「CSVエクスポート」 overlaps the existing profile permission 「データのエクスポート」 (`profiles.export_data`, 6-E):
     extend or rename that one, do not add a second. The audit log is built in M10: decide in M9 which part comes first.
   - Note: "anonymised data in dev" above conflicts with "fake data only" (§10): use fake data unless the Japanese side
     confirms in writing that anonymised production data may leave production.

10. **M10 — Security and audit (spec §7)**
    - **2FA required** for every user: TOTP authenticator app (+ recovery codes). Admin can reset a user's 2FA.
      Optional later: email one-time code.
    - **Audit logs** (read-only, admin screen, CSV export):
      login history (success/failure, IP, user agent), setup changes (objects, fields, permissions, users,
      approval/flow definitions), data export/import, record deletes.
    - Session policy: idle timeout (tenant setting, default 2 h), sign out all sessions.
    - Password policy settings (length, complexity, lockout already in M2-B).
    - Encryption at rest: confirm DB/storage encryption settings for production (M13); encrypted text fields already in M4.
    - Tests: 2FA enrolment and login, recovery code, lockout, audit entries for each event type.

11. **M11 — Approval process (承認申請)**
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

12. **M12 — Flow automation (フロー)**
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

13. **M13 — Production on AWS Tokyo + go-live of Stage 1**
    - Infrastructure as code (Terraform): ECS Fargate (api, web, worker), Aurora PostgreSQL (encrypted, Multi-AZ),
      ElastiCache Redis, S3 (attachments, CSV, encrypted), CloudFront, SES, Secrets Manager, CloudWatch.
    - Backups: daily, keep 30 days, copy to Osaka; written and tested restore procedure (RTO 8 h, RPO 1 day).
    - Separate AWS accounts or VPCs for dev/staging/production; production access only from Japan-based staff.
    - Monitoring and alerts; performance check (3 s screen target) with production-like volume.
    - Salesforce migration: final run in production by Japan-based staff using the M9 tool; reconciliation sign-off.
    - Run NovaCRM and Salesforce in parallel for at least 1 month (spec §8). Acceptance test (受入テスト) checklist.

### Stage 2 — integrations and automation

14. **M14 — Integration framework + Sansan**
    - Integration settings screen: credentials stored encrypted (Secrets Manager in prod), enable/disable, test connection.
    - Generic sync job runner (BullMQ repeatable jobs), rate limiter per service, retries with backoff,
      sync log per run (fetched / created / updated / skipped / errors), error notification to admins.
    - **Sansan** (business cards → Account, Contact): every hour fetch only cards changed since the last run
      (Open API: max 10 requests/second, max 300 items per request — respect both).
      Match existing data: company name (normalised: 株式会社 / (株) / full-width/half-width) and email.
      New company → Account; new person → Contact. Possible duplicates → a review queue instead of auto-merge.
      No delete notification API: run a full reconciliation monthly and flag cards that disappeared.
    - Tests with a mock Sansan server: incremental fetch, rate limits, matching rules, review queue, monthly reconcile.

15. **M15 — 楽楽販売 ↔ Order**
    - API link (requires the API連携オプション contract): max **20 requests per minute per account**.
    - Direction and field mapping are decided in 要件定義; build mapping as configuration, matched by 注文番号.
    - Large volumes: CSV with 自動処理付きCSV取込 (max 5,000 rows per file) — split files automatically.
    - Note from the spec: data written by API does **not** run 楽楽販売's own automation; use CSV when it must.
    - Sync log and conflict rule (which side wins per field). Tests with a mock server.

16. **M16 — TKC (FXクラウド) CSV + scheduled CSV**
    - Export sales and payments as journal entries (仕訳) CSV in the format of the confirmed TKC product.
    - Mapping tables for 勘定科目 and 税区分 (set together with the accounting firm), per tenant.
    - Daily scheduled export (M9 scheduler); export history; re-export of a period.
    - API link only after TKC's review and contracts (秘密保持契約, API利用契約) — keep a TODO.

### Stage 3 — Field Service (own build, spec §5)

17. **M17 — Field Service**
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
