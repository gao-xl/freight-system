# v1.0 核心 API 速查

所有业务接口均挂载在 `/api` 前缀下，除 `/api/health` 与 `/api/auth/login` 外均需携带 `Authorization: Bearer <token>`。

## 1. 认证与系统

- `POST /api/auth/login` —— 登录换取 Access / Refresh Token
- `GET /api/health` —— 数据库与服务健康检查
- `GET /api/system/defaults` —— 系统默认币种与基础配置

## 2. 客商与报价

- `GET/POST/PUT/DELETE /api/customers` —— 客户 CRUD
- `GET /api/customers/:id/credit-summary` —— 获取客户信用额度占用、超期应收笔数与警示文案
- `GET/POST/PUT/DELETE /api/quotations` · `POST /api/quotations/:id/convert` —— 报价转订单

## 3. 订单与海运 FCL 操作

- `GET/POST/PUT/DELETE /api/orders` —— 列表（支持 `type` / `status` / `releaseStatus` / `keyword` / `deleted=1`）
- `POST /api/orders/:id/duplicate` —— 一键复制历史订单建新单（继承客商/航线/条款/车队，清空 SO/MBL/船期/四截/箱号/放单）
- `GET /api/orders/:id/flow` · `POST /api/orders/:id/advance` —— 履约节点查询与推进
- `GET /api/orders/:id/containers` · `PUT /api/orders/:id/containers` —— 一单多箱保存（自动计算 `vgmWeight = weight + tareWeight`，汇总回写 `Order`）
- `GET /api/orders/:orderId/bl-defaults` —— 从客户与箱单汇总提单预填默认值
- `GET /api/orders/:orderId/bills-of-lading` · `POST/PUT /api/bills-of-lading` —— 提单 SSOT 维护（主单变更同步回写 `Order.mblNo`）

## 4. 财务计费、锁费与水单核销

- `GET/POST/PUT/DELETE /api/finance` —— 费用流水（支持 `unitPrice × quantity × unitType`，缺汇率时明确返回 HTTP 400）
- `POST /api/finance/:id/lock` · `POST /api/finance/:id/unlock` · `POST /api/finance/orders/:orderId/lock-fees` —— 费用锁费/解锁/整票锁费
- `POST /api/finance/:id/writeoff` · `POST /api/finance/:id/reverse` —— 单笔核销与红字冲销
- `GET/POST /api/finance/receipts` · `POST /api/finance/receipts/:id/allocate` —— 收款水单登记与同客户同币种跨多票订单拆分核销

## 5. 放单控制

- `POST /api/orders/:id/release` —— 发起放单（本单应收全额核销完成自动批准，存在未收则转人工审批）
- `POST /api/release/:id/approve` —— 经理审批批准或驳回
- `GET /api/release` · `GET /api/release/orders/:id` —— 查询放单列表、放单台账、分币种未收与客户信用警示
- `POST /api/orders/:id/release/revoke` —— 撤销已批准但未交付的放单（解除财务放单锁定）
- `POST /api/orders/:id/release/deliver` —— 登记电放/快递/当面实际交付凭证

## 6. 固定模板 PDF 导出

- `GET /api/documents/pdf/booking/:orderId` —— 订舱确认书 PDF
- `GET /api/documents/pdf/bl/:orderId` —— 提单确认件 PDF
- `GET /api/documents/pdf/debit-note/:orderId` —— 费用通知单（Debit Note）PDF
- `GET /api/documents/pdf/statement?customerId=&month=` —— 客户月结对账单 PDF
