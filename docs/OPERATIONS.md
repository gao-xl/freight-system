# 部署与运维指南（v1.0）

## 1. 环境要求

- **生产 / Docker 部署**：Docker Engine + Docker Compose v2，内置 PostgreSQL 16 与轻量 `pdfkit`（镜像已包含 `font-noto-cjk` 与 `postgresql-client`）。
- **本地研发**：Node.js 22 LTS + PostgreSQL 15/16（本系统唯一支持 PostgreSQL，不再依赖 Redis、Chromium、Tesseract）。

## 2. 一键启动（Docker Compose）

```bash
cp .env.example .env
# 在 .env 中设置高强度 DB_PASSWORD 与 JWT_SECRET

# 首次初始化数据库表结构与 FCL 演示样单（注意会重建演示库）
docker compose run --rm backend npm run seed

# 启动 PostgreSQL、Backend 与 Frontend
docker compose up -d
```

启动后访问 `http://localhost:8080`，后端健康探活：`GET /api/health`。

## 3. 生产升级与数据库迁移

```bash
npm --prefix backend run db:migrate
```

基线迁移位于 `backend/migrations/0001-v1-baseline-schema.js` 与 `0002-v1-seed-reference.js`，可幂等重复执行。

## 4. 验证门禁

```bash
# 后端路由防重、单测、PDF 模板测试与 Lint
node backend/scripts/validate-routes.js
npm --prefix backend run test:unit
npm --prefix backend run test:pdf
npm --prefix backend run lint

# PostgreSQL 真实库并发与事务集成测试（需配置可连通的测试库）
npm --prefix backend run test:integration

# 前端生产构建、单测与 ESLint
npm --prefix frontend run build
npm --prefix frontend run test
npm --prefix frontend run lint
```

## 5. 备份与灾难恢复

- 手动执行备份：`npm --prefix backend run backup`（基于 `pg_dump` 归档业务库、`uploads/` 与脱敏环境信息）。
- 灾难恢复：`npm --prefix backend run restore -- --file <backup.tar.gz>`（还原前校验归档完整性与数据库可恢复性，失败时回滚不破坏现有数据）。
