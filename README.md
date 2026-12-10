# Freight System v1.0 —— 开源海运整箱（FCL）货代操作系统

[English](./README.en.md) · [文档中心](./docs/README.md) · [架构与 UI 规范](./docs/ARCHITECTURE.md) · [部署与运维](./docs/OPERATIONS.md)

Freight System 是一套面向中小型货代与国际物流团队的开源运营结算系统。**v1.0 收敛聚焦海运整箱（FCL）日常核心作业闭环**：从客户报价、订单建单与多箱配载、四截与免箱期预警、提单与报关单证、单价×数量计费与财务锁费，到收款水单跨单拆分核销与放单管控。

> 历史早期扩展模块（空/陆运扩展占位、AI、自定义表单与打印设计器、客户门户等）已从 v1.0 主干剔除并完整归档于 Git 分支 / 标签 `archive/pre-v1-full`。

---

## 核心特性

- **工作台与即时预警**：首页直观呈现多币种营收毛利 KPI、48 小时四截（SI / VGM / 截关 / 截港）与目的港免箱期预警队列、待审批放单队列。
- **高效下单与多视角工作台**：
  - 订单列表支持 4 分栏（全部 / 海运出口 / 海运进口 / 待放单）、一键复制历史订单建新单、下单时自动触发客户信用与超期应收提醒。
  - 单击行呼出右侧 `580px` 快速预览抽屉（支持 `Esc` 关闭），或进入 **5-Tab FCL 单票工作台**（概览与节点 / 订舱配载与一单多箱 / 提单报关单证 / 应收应付费用 / 放单与交付）。
- **箱单与提单 SSOT**：集装箱表支持 `20GP/40GP/40HQ/45HQ/20RF/40RF` 与皮重自动推导 VGM 并回写订单汇总；提单支持一键从客户档案与箱单预填（`bl-defaults`）。
- **严肃财务与并发防线**：
  - 费用支持单价 × 数量计价、月固定汇率严格校验（缺汇率直接拦截不静默兜底）、操作员/财务锁费与账期锁帐。
  - **收款水单与跨单拆分核销**：支持登记一笔客户到账水单，同币种跨多票未结清应收拆分核销（PostgreSQL 升序行锁防死锁超配）。
  - **放单硬控**：未全额核销强制转人工审批、禁止申请人自审、放单后锁定应收费用防篡改，并支持撤销批准（`revoke`）与交付凭证登记（`deliver`）。
- **固定模板商务 PDF & Excel 导入导出**：内置轻量纯 `pdfkit` 生成 4 套固定 PDF（订舱确认书、提单确认件、费用通知单 Debit Note、客户月结对账单），无需 Chromium 即可稳定运行在 1G 内存主机。
- **飞书/Notion 通透风 Light + Dark 双主题**：内置 `⌘K` 全局秒搜命令面板，全量页面统一 Loading / Error 重试 / Empty 规范态。

---

## 技术栈

- **前端**：Vue 3 (`<script setup>`) · Vite 5 · Pinia · Vue Router · Element Plus（Light/Dark 双色 Token）· ECharts
- **后端**：Node.js 20/22 · Express · Sequelize ORM · `pdfkit` · `exceljs` · PostgreSQL 16（单库零 Redis 依赖）

---

## 快速开始

### Docker Compose 一键启动（推荐）

```bash
cp .env.example .env
# 编辑 .env，设置高强度 DB_PASSWORD 与 JWT_SECRET

# 首次建表并导入含海运 FCL 样单的演示数据
docker compose run --rm backend npm run seed

# 启动 PostgreSQL、后端与前端（访问 http://localhost:8080）
docker compose up -d
```

默认演示账号（初始密码 `123456`，首次登录须按安全规范修改密码）：`admin`、`manager`、`operator`、`finance`。

### 本地开发与校验

```bash
# 后端校验
node backend/scripts/validate-routes.js
npm --prefix backend run test:unit
npm --prefix backend run test:pdf
npm --prefix backend run lint

# 前端校验
cd frontend && npm run build && npm run test && npm run lint
```

---

## 目录结构

```text
freight-system/
├── backend/
│   ├── migrations/          # v1.0 基准建表与 RBAC 迁移
│   ├── scripts/             # 路由校验、引导初始化、备份与恢复脚本
│   ├── src/
│   │   ├── core/            # orderLock 并发锁、auditService 审计
│   │   ├── domains/         # auth / crm / quotation / order / finance / document / system
│   │   ├── seedData/        # RBAC 预设与 v1.0 FCL 出口/进口样单
│   │   └── services/        # 汇率、PDF 渲染、导入导出、备份服务
│   └── tests/               # 单元测试、PDF 测试、PostgreSQL 集成测试
├── frontend/
│   └── src/
│       ├── api/             # 按 7 域收敛的 Axios API 模块
│       ├── components/      # AsyncStateWrapper、OrderPreviewDrawer、5-Tab 工作台与水单核销抽屉
│       ├── layouts/         # MainLayout（11 项侧边栏、Cmd+K 全局搜索、双主题切换）
│       └── views/           # Dashboard、OrderWorkspace 等核心业务视图
└── docs/                    # v1.0 架构、API、安全与运维文档
```

## License

MIT
