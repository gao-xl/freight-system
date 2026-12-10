# Freight System v1.0 — Open-Source Sea-Freight FCL Operations & Billing System

[中文说明](./README.md) · [Documentation](./docs/README.md) · [Architecture](./docs/ARCHITECTURE.md) · [Operations](./docs/OPERATIONS.md)

Freight System is an open-source operations and financial settlement platform built for small-to-medium freight forwarders. **v1.0 converges strictly on core Sea-Freight FCL workflows**: CRM & quotations, FCL bookings, four-cutoff & detention free-time alerts, container & B/L management, unit-price billing with fee locking, cross-order payment receipt allocation, and release controls.

> Legacy experimental modules (non-core portals, AI placeholders, form/print designers, etc.) have been removed from v1.0 and preserved in the `archive/pre-v1-full` branch/tag.

---

## Key Capabilities

- **Operational Dashboard**: Multi-currency AR/margin KPIs, 48h cutoff (SI / VGM / Customs / Port) and detention free-time warning queue, and pending release approvals.
- **Order Preview & 5-Tab FCL Workspace**:
  - Order list with 4 tabs (All / Sea Export / Sea Import / Pending Release), one-click order duplication, and instant customer credit/overdue warning on creation.
  - Slide-over `580px` quick preview drawer (`Esc` to close) plus a full **5-Tab FCL Workspace** (Overview & Milestones / Booking, Cutoffs & Containers / B/L, Customs & Docs / AR & AP Fees / Release & Delivery).
- **Container & B/L SSOT**: Standard container types (`20GP/40GP/40HQ/45HQ/20RF/40RF`), automatic VGM (`cargo + tare`), order totals rollup, and B/L prefill from customer/container defaults (`bl-defaults`).
- **Financial & Release Controls**:
  - `unitPrice × quantity` billing, strict monthly FX lookup (fails fast with HTTP 400 when rates are missing), fee locking, and accounting period lock guards.
  - **Cross-Order Receipt Allocation**: Register a `PaymentReceipt` and split/allocate it across multiple open same-currency AR records with PostgreSQL deadlock-safe ascending `orderLock`.
  - **Release Guardrails**: Auto-approve only when AR is fully settled; block self-approval; lock order fees once approved/delivered; support structured `revoke` and `deliver` tracking.
- **4 Fixed PDF Templates**: Lightweight `pdfkit` templates (Booking Confirmation, B/L Confirmation, Debit Note, Monthly Customer Statement) without Chromium memory overhead.
- **Feishu/Notion-Inspired Light + Dark UI**: Built-in `⌘K` command search palette and consistent loading/error-retry/empty states.

---

## Tech Stack

- **Frontend**: Vue 3 (`<script setup>`) · Vite 5 · Pinia · Vue Router · Element Plus (Light/Dark tokens) · ECharts
- **Backend**: Node.js 20/22 · Express · Sequelize ORM · `pdfkit` · `exceljs` · PostgreSQL 16

---

## Quick Start (Docker Compose)

```bash
cp .env.example .env
# Set strong DB_PASSWORD and JWT_SECRET in .env

# Initialize schema and FCL demo samples
docker compose run --rm backend npm run seed

# Start PostgreSQL, backend, and frontend (http://localhost:8080)
docker compose up -d
```

Seeded accounts (`admin`, `manager`, `operator`, `finance`; initial password `123456`, forced password change on first login).

## Verification Commands

```bash
node backend/scripts/validate-routes.js
npm --prefix backend run test:unit
npm --prefix backend run test:pdf
npm --prefix backend run lint

cd frontend && npm run build && npm run test && npm run lint
```

## License

MIT
