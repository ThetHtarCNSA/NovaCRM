# NovaCRM

Metadata-driven, multi-tenant CRM for Japanese business customers.
See [CLAUDE.md](CLAUDE.md) for architecture, conventions and the milestone plan.

## Requirements

- Node.js 26 (see `.nvmrc`)
- Docker Desktop (for PostgreSQL 17 and Redis)

## Getting started (Windows PowerShell)

```powershell
Copy-Item .env.example .env   # first time only
docker compose up -d          # start PostgreSQL + Redis
npm install                   # install all workspace packages
npm run db:migrate            # run database migrations
npm run db:seed               # seed demo data
npm run dev                   # API: http://localhost:4000  Web: http://localhost:3000
```

Health check: <http://localhost:4000/health>

## Scripts

| Command              | What it does                                      |
| -------------------- | ------------------------------------------------- |
| `npm run dev`        | Run shared (watch), API and web together          |
| `npm run build`      | Build all packages                                |
| `npm run lint`       | ESLint for the whole repo                         |
| `npm run format`     | Format all files with Prettier                    |
| `npm run typecheck`  | TypeScript type-check in every workspace          |
| `npm test`           | Unit tests (Vitest) in every workspace            |
| `npm run test:db`    | Database tests incl. RLS isolation (needs Docker) |
| `npm run test:e2e`   | End-to-end tests (Playwright, starts the web app) |
| `npm run db:migrate` | Apply migrations + create the app DB role         |
| `npm run db:seed`    | Seed demo tenant and users (local only)           |

First-time e2e setup: `npx playwright install chromium` (run inside `apps/web`).

## Database roles and tenant isolation

- `DATABASE_URL` is the **owner** role. Only `db:migrate` and `db:seed` use it.
- `DATABASE_APP_URL` is the role the **API** uses. It is not superuser and not
  table owner, so PostgreSQL Row-Level Security always applies.
  `db:migrate` creates it.
- Tenant data is only visible inside `withTenant(db, tenantId, trx => ...)`
  (`apps/api/src/database/tenant-context.ts`). Without it, queries return no rows.

Demo login after seeding: `admin@example.co.jp` / `demo1234` (local only).

## Layout

```
apps/api         NestJS REST API (port 4000)
apps/web         Next.js App Router web app (port 3000), ja/en
packages/shared  Field-type registry, zod schemas, shared types
```
