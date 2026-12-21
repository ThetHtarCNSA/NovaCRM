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
| `npm run test:e2e`   | End-to-end tests (Playwright, starts the web app) |
| `npm run db:migrate` | Apply pending Kysely migrations                   |
| `npm run db:seed`    | Seed demo data                                    |

First-time e2e setup: `npx playwright install chromium` (run inside `apps/web`).

## Layout

```
apps/api         NestJS REST API (port 4000)
apps/web         Next.js App Router web app (port 3000), ja/en
packages/shared  Field-type registry, zod schemas, shared types
```
