# 货代财务核心记账、月结/年结锁账与费用更改单 总体设计文档（V2）

> 日期：2026-12-22
> 状态：已评审确认，进入全量实施

## 一、目标与系统定位

- **系统定位**：面向货代业务的**生产级 AR/AP（应收/应付）结算与管理会计台账**（非复式借贷总账科目体系），以 `FinanceRecord`、`PaymentReceipt`、`PaymentRecord`、`PaymentAllocation`、`Invoice`、`AccountingPeriod`、`FiscalYear`、`FeeChangeOrder` 构成端到端资金与损益闭环。
- **核心目标**：
  1. **核心记账止血加固**：消除已核销/已开票费用篡改与硬删除、多币种混加、客户对账单误减应付、反核销残留、开票崩溃等账实不符根因；
  2. **月度与年度账期闭环**：建立顺序结账、权责/收付分离锁账、过渡期双开、提前开启新年度、年末封账与往来余额结转基准；
  3. **合规费用更改单闭环**：历史已锁账/已锁费/已放单订单统一走审批更改单，不动历史账期，差额以同方向正/负记录落入当前开放账期。

## 二、核心记账引擎加固（P0/P1）

1. **费用记录防篡改与生命周期门禁**：
   - `paidAmount !== 0`、`invoiceNo != null`、`status === 'paid'` 或已关联有效 `PaymentAllocation` 的费用禁止直接删除与篡改 `amount/unitPrice/quantity/currency/direction/counterpartyId/orderId`；
   - `FinanceRecord.beforeUpdate` 补充监听 `settleMonth` 与 `exchangeRateMode` 变更并自动重算 `localAmount`。
2. **统一本位币与全系统多币种聚合口径**：
   - 本位币统一由 `CompanyProfile.defaultCurrency`（默认 `CNY`）决定；
   - `convertTo` 优先正向查 `getRate(from, to)` 做乘法，缺失正向汇率时才做单次倒算；
   - `/finance/summary`、账期结账汇总、AR/AP 对账统一以本币 `localAmount` 为主并附分币种明细；应收对账 `invoiceGap` 按未税开票额 `invoice.amount` 比对；
   - 客户月结对账单仅统计应收（`receivable`），余额修正为 `应收 - 已收`，按币种分组展示；
   - AR 账龄修复 `settled.count` 错误并排除 `waived`；客户信用额度排除 `waived` 且遇到缺汇率外币显式告警。
3. **核销、水单、反核销、开票与对账闭环统一**：
   - 四条核销轨道（`writeoff`/`batchWriteoff`/`createPayment`/`allocateReceipt`）统一写入 `PaymentAllocation`；修复 `writeoff` 超额静默截断、`batchWriteoff` 金额分摊语义；
   - 水单反核销同步回退：① `Invoice.status`（`paid → issued`）；② `PaymentRecord`（`active → reversed` 或扣减金额/笔数）；③ `realizedGainLoss`；分次核销汇兑损益改为累加；
   - 业务日期统一使用本地日期函数（`YYYY-MM-DD`），避免东八区 UTC 跨月偏移；`createPayment` 单号改用 `genCode` 防并发冲突；
   - 补齐后端 `taxRateService.resolveTaxRate` 修复勾选费用开票 `ReferenceError` 崩溃；
   - 加固 `autoMatch`（数据隔离、锁账/锁费校验、同币种、禁止覆写已有 `invoiceNo`）；
   - 将 `reconciliationService.buildXlsx` 裸 XML 替换为 `exportService`（ExcelJS）标准 `.xlsx`；
   - 红字冲销改为同方向负额记录（`recordType = 'reversal'`）。

## 三、月度结账 / 锁账 / 开启新账期

- 三态顺序状态机：`open → closed → locked`，支持「结账并锁账」快捷操作；`closed` 与 `locked` 均冻结普通写入；严格按月顺序结账/锁账、倒序反解锁；支持显式「开启下月账期」允许过渡期双开。
- 结账前分级体检：
  - 硬拦截：上月未锁账、存在未审完更改单、本账期存在缺汇率/缺本币折算费用；
  - 软预警：未锁费草稿费用、草稿发票、未全额分配水单、未结清 AR/AP。
- 权责与收付分离：冻结已结账/锁账期的费用增删改/锁费解锁、该期收付款流水（`paidAt`/`receivedDate`）、该期开票/作废（`issuedAt`）与当期汇率修改；允许次月开放期对历史未结清费用核销与补开票。
- 堵住全部 7 处锁账旁路：`batchUpdate` 目标 `settleMonth`、清空 `settleMonth`、`batchCreate` 默认当月漏校（取消整单连坐拦截）、报价转单、自动生应收、借记单 `beforeWrite`、软删恢复、历史汇率修改（含 `invalidateRateCache()`）。
- 新建费用未指定 `settleMonth` 时，按订单 `ATD → ETD → 当前开放账期` 推导（船期月已封账顺延当前开放期），强制持久化 `YYYY-MM-01`；统一全报表为 `settleMonth` + 本币口径。

## 四、年底结账锁账 & 开启新的一年

- 「提前开启新年度」：创建次年 `FiscalYear`，初始化并开放次年 1 月账期，复制当年 12 月固定汇率作为次年 1 月初始汇率，为 `yearly` 号段生成新年度号段。
- 「正式年度结账封账」：校验当年 1~12 月全部 `locked` 且无在途更改单，固化年度本币/分币种损益快照及年末客户应收/供应商应付未结清余额快照。
- 反解锁约束：已封账年度必须先由高权限（管理员/经理 + 二次认证 + 必填原因）执行「反年结」，再按月倒序解锁。
- `NumberSegment` 新增 `resetPolicy`（`none`/`yearly`，默认 `none`）与 `fiscalYear`。

## 五、财务费用更改单（Fee Change Order）

- 按订单一单多行（`add`/`increase`/`decrease`/`void`），适用于已锁账期、已锁费或已放单订单。
- 操作员/销售/财务/经理均可发起（遵循数据隔离与应收脱敏）；普通更改单由 `finance:approve` 单级审批且**禁止自审**；导致订单毛利转负或涉及已封账年度时强制升级经理/管理员终审。
- 审批事务严格按 `AccountingPeriod (FOR UPDATE) → Order (withOrderLock) → FinanceRecord` 锁序执行，不动历史记录，在目标开放账期追加同方向正/负差额 `FinanceRecord`（`recordType = 'adjustment'`）。
- 负额费用支持与同客户/供应商、同币种正额费用净额核销/贷项抵扣；原费已结清保留为待退/可抵扣贷项；原费已开票时标记 `invoiceAdjustStatus = 'pending'` 提示补开红字/差额发票。

## 六、数据库调整（迁移 `0007`）

- 新增表：`FiscalYears`、`FeeChangeOrders`、`FeeChangeOrderItems`。
- 调整表：`AccountingPeriods`、`FinanceRecords`（含升级有符号 `chk_finance_records_paid_bounds`）、`PaymentRecords`、`PaymentAllocations`、`NumberSegments`。
- 备份白名单：`backupModules.js` 的 `finance` 模块补充新增 3 张表。

## 七、分阶段落地计划

- **Phase 1**：增量迁移 `0007` + 模型 + 备份白名单 + 核心记账 P0 止血 + 月结/年结/锁账闭环 + 税率/对账/导出/反核销修复 + 前端账期/年结/对账页改造。
- **Phase 2**：费用更改单领域服务、审批流与 REST 接口 + 订单财务 Tab / 财务更改单管理 UI。
- **Phase 3**：红字净额核销 / 贷项抵扣 + 四轨道统一 `PaymentAllocation` + 红字冲销重构 + 完整单测/集成测试验证。
