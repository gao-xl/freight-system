# Freight Forwarding Management System

An open-source freight forwarding system for **one-person companies (OPC) and small teams (3–4 people)**, deployable on-premises. It covers the full core business loop: customers, quotations, orders, booking, customs, documents, shipment tracking, finance, and invoicing. Frontend/backend are separated, data lives in PostgreSQL, and it ships with role-based access control plus group-level data isolation.

The project's core strength is its **deep secondary-development (customization) capability** — three tiers of extension points (config-level / file-level / plugin-level), designed so a small team can adapt it without fighting the framework.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/gao-xl/freight-system/actions/workflows/ci.yml/badge.svg)](https://github.com/gao-xl/freight-system/actions/workflows/ci.yml)

> **Note on language**: the UI and the in-depth design docs are currently in **Chinese**. The API reference (Swagger/OpenAPI) is language-neutral. We plan to add English docs and i18n progressively — see the roadmap. Pull requests are welcome for translations.

## Features

- **Customers & suppliers**: profiles, 360° view (orders / finance / credit), multiple contacts, follow-up records, Excel bulk import
- **Orders & business loop**: import/export orders, multi-container per order, workflow nodes, booking, customs, documents, tracking, cargo release
- **Finance & invoicing**: accounts receivable/payable, batch reconciliation, invoicing, statements, period-end closing, AR aging
- **Quotations & rates**: quotation (send / confirm / convert to order), rate library search and comparison
- **Alerts & automation**: configurable rule engine, automatic node advancement, automatic AR generation
- **System administration**: RBAC permissions, group data isolation, custom fields, audit log, backup/restore, health monitoring
- **Customer portal**: self-service order lookup, bill and bill-of-lading PDF download, online shipping instructions (SI)

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Vue 3 · Vite · Element Plus · Pinia · Vue Router · Axios · ECharts |
| Backend | Node.js (≥22) · Express · Sequelize ORM · JWT · Helmet · rate limiting |
| Database | PostgreSQL 16+ (PostgreSQL only) |
| Auth | JWT + bcrypt + RBAC (roles / permissions / user-role / role-permission) |

## Quick start

Local development requires Node.js ≥ 22 and PostgreSQL 16+.

```bash
# Backend
cd backend
npm install
cp ../.env.example ../.env
npm run seed          # first-time init: create tables + demo data
npm run dev           # http://localhost:3000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev           # http://localhost:5173 (proxies /api to :3000)
```

Default accounts (first login forces a password change):

| Account | Role |
| --- | --- |
| admin | System administrator |
| manager | Manager |
| operator | Operator |
| finance | Finance |

### Database initialization

| Scenario | Command | Notes |
| --- | --- | --- |
| Fresh deploy / dev reset | `npm run seed` | Rebuilds schema + demo data, **wipes existing data** |
| Version upgrade (keep data) | `npm run db:migrate` | Incremental migration — use this in production |

Configure `DB_HOST / DB_PORT / DB_NAME / DB_USER / DB_PASSWORD` in `.env`.

### Online demo (one command)

```bash
docker compose -f docker-compose.demo.yml up -d
```

- Frontend: http://localhost:8080 (admin / 123456)
- Swagger API docs: http://localhost:3000/api-docs
- Documentation site: http://localhost:8080/docs

This demo compose is self-contained (bundled demo credentials, auto-seeds demo data) and requires no `.env` setup. **Do not use it in production** — use `docker-compose.yml` instead.

## Project structure

```
backend/
├── src/
│   ├── server.js            # entry: middleware, route mounting, module loading, graceful shutdown
│   ├── routes/              # business routes
│   ├── controllers/         # controllers (baseController is a unified CRUD factory)
│   ├── middleware/          # auth / dataScope / validate / audit / observability
│   ├── models/              # Sequelize models
│   ├── services/            # business services (dataAccess / workflow / automation / alert …)
│   ├── integrations/        # external adapter integrations
│   ├── modules/             # plugin modules (notification, qingdao-port, …)
│   └── migrations/          # database migrations
frontend/
└── src/
    ├── views/               # pages
    ├── api/                 # API wrappers
    ├── router/              # routes
    └── layouts/             # layout & menu
```

## Documentation

- API quick reference: [`docs/API接口速查.md`](docs/API接口速查.md) (Chinese)
- Live API docs: start the backend and open `/api-docs` (Swagger, with examples)
- Docs index: [`docs/文档总览索引.md`](docs/文档总览索引.md) (Chinese)
- Overall design: [`docs/项目设计方案.md`](docs/项目设计方案.md) (Chinese)
- Secondary development: [`docs/二开指南.md`](docs/二开指南.md) (Chinese)
- Security design: [`docs/安全设计.md`](docs/安全设计.md) (Chinese)
- Contributing: [`CONTRIBUTING.md`](CONTRIBUTING.md) (Chinese)

## Deployment

- Frontend: `cd frontend && npm run build` → output in `frontend/dist/`, serve via Nginx proxying `/api`
- Backend: `node src/server.js`, run under pm2. Production must set `NODE_ENV=production` and `JWT_SECRET`
- Docker: `docker compose up -d` (bundled PostgreSQL, resource limits and health checks)
- Pre-deploy check: `cd backend && node scripts/check-env.js`
- Backup / restore: `cd backend && npm run backup` (archives to `backend/backups/`, keeps last 7), restore with `npm run restore`
- Production hardening: `cd backend && npm run security:harden -- --apply --force-admin-password` (dry-run by default; add `--apply` to enforce)
- Monitoring: `/api/metrics` (Prometheus), `/api/health` (DB connectivity)

## Security

- JWT secret must be provided via environment in production; the server refuses to start without it
- Helmet security headers, CORS allowlist, global and login rate limiting
- Upload filename-extension allowlist, path-traversal validation, field protection
- bcrypt password hashing, audit log, RBAC permission points, data-scope isolation
- Pre-seeded accounts (demo/init) are all `mustChangePassword=true`, forcing a password change on first login

See [`docs/安全设计.md`](docs/安全设计.md) for the full security design. For reporting vulnerabilities, see [`SECURITY.md`](SECURITY.md).

## Community

- 💬 **Discussions** (Q&A, ideas, customization tips): https://github.com/gao-xl/freight-system/discussions
- 🐛 **Bug reports / feature requests**: open an [Issue](https://github.com/gao-xl/freight-system/issues) using the templates
- 🤝 **Contributing**: see [`CONTRIBUTING.md`](CONTRIBUTING.md) — PRs merged into `dev`, Conventional Commits required
- 📜 **Code of conduct**: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)

## License

[MIT](LICENSE) © freight-system contributors
