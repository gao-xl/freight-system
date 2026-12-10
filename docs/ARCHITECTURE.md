# 系统架构（v1.0 海运整箱 FCL 版）

## 1. 产品定位

Freight System v1.0 聚焦**中小货代团队日常海运整箱（FCL）进出口核心闭环**：

**CRM 客户/报价 → 订单与多箱配载 → 订舱与四截/免箱期跟踪 → 提单/报关/随附单证 → 单价×数量计费与财务锁费 → 水单登记与跨单拆分核销 → 放单审批/撤销/实际交付**

## 2. 后端 7 域架构（`backend/src/domains/`）

| 域目录 | 核心职责 |
|---|---|
| `auth` | 登录认证、Token 刷新、RBAC 角色权限、小组与数据权限（`dataScope`） |
| `crm` | 客户/联系人/跟进、客户信用与超期汇总（`credit-summary`）、供应商管理 |
| `quotation` | 报价单与报价明细、一键转正式订单 |
| `order` | FCL 订单全生命周期、复制建单（`duplicate`）、节点推进、订舱、`OrderContainer` 与 VGM 自动计算、报关、`BillOfLading` SSOT 与 `bl-defaults`、放单策略/审批/撤销/交付 |
| `finance` | 应收/应付台账、单价×数量计费、缺少汇率直接 400 阻断、财务锁费（`feeStatus`）、放单锁定防护、收款水单（`PaymentReceipt`）跨单拆分核销、红字冲销、账期关闭/锁帐、发票、多币种对账、利润报表 |
| `document` | 单证状态流转与附件上传下载、4 类固定格式 `pdfkit` PDF 模板、Excel 模板与批量导入 |
| `system` | 公司配置、系统默认参数、审计日志、健康检查、运维备份与还原 |

核心基础设施位于 `backend/src/core/`（如基于 `pg_advisory_xact_lock` + 升序加锁防死锁的 `orderLock.js`、`auditService.js`）。

## 3. 前端 A/B/C/D 分区与 11 项侧边栏（`frontend/src/`）

- **总览与工作台**：工作台驾驶舱（`/dashboard`，含 48h 四截/免箱预警队列、待审批放单队列、多币种 KPI）
- **A 区 · 接单与客商**：报价管理（`/quotations`）、订单管理（`/orders`，含 4 分栏、右侧 580px `OrderPreviewDrawer` 及 5-Tab `OrderWorkspace`）、客户档案（`/customers`）、供应商库（`/suppliers`）
- **B 区 · 操作与单证**：订舱管理（`/bookings`）、报关管理（`/customs`）、提单与单证（`/documents`）
- **C 区 · 财务与结算**：费用台账（`/finance`，含 `ReceiptAllocateDrawer` 水单跨单拆分核销）、发票开票（`/finance/invoices`）、客户对账单（`/finance/statement`）
- **D 区 · 系统管理**：系统设置（`/system`，含用户、角色权限、小组、公司设置、健康检查）

主题体系采用 `design-tokens.css` + `useTheme.js` + `element-plus/theme-chalk/dark/css-vars.css`，支持飞书/Notion 风格 Light（`#3370FF`）与 Dark（`#4D84FF`）实时切换，并统一接入 `AsyncStateWrapper` 处理加载/错误/空态。
