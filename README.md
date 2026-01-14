# Brevy Take-Home (bootstrap)

This repo is bootstrapped with:
- Next.js (TypeScript) API backend
- Postgres (Docker Compose)
- Drizzle + pg-boss dependencies installed (not wired yet)

## Requirements
- Node.js (recent LTS)
- `pnpm`
- Docker Desktop (or Docker engine) for Postgres

## Quick start

```bash
pnpm install
pnpm dev
```

The API runs on **port 3005**.

- Health check: `http://127.0.0.1:3005/api/health`

## Database commands

```bash
pnpm db:up
pnpm db:down
```

## Environment
- Copy `.env.example` to `.env` if/when you want local env files.

