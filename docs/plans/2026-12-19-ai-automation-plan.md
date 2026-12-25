# Freight System (Logix Lite v1.0) —— AI 替代人工全链路架构与实施方案

> **文档状态**：设计定稿（待实施）  
> **制定日期**：2026-12-19  
> **适用基线**：`freight-system` v1.0 海运整箱（FCL）核心闭环（Node.js 22 + Express + Sequelize + PostgreSQL 16 + Vue 3 + Element Plus）  
> **核心目标**：以**标准 OpenAI 兼容 API + 多端点模型池 + 4 层本地化省 Token 漏斗 + 双模型并行盲审 + 人机草稿确认闭环**，全面接管中小货代团队（OPC / 3-5 人团队）日常操作、单证、财务、商务中最耗时的“看单、敲字、核对、凑单”重复性人工劳动。

---

## 一、战略定位与架构红线

### 1.1 从“独立聊天框”转向“嵌入式岗位替身”
历史归档分支（`archive/pre-v1-full`）曾尝试“独立 AI 聊天工作台 + 容器内重型 Tesseract OCR”，存在复杂表格识别率低、内存占用高、业务员仍需跨页面复制粘贴三大痛点。本方案确立全新设计范式：

1. **嵌入式动作 + 全局投递双驱动**：砍掉无业务上下文的纯聊天玩具，将 AI 直接嵌入报价、建单、订舱、提单/报关、水单核销、应付对账页面，并在顶栏提供「全局智能投递箱」集中分拣混杂单据。
2. **本地确定性引擎先行，AI 按需兜底**：凡是能靠文件哈希缓存、Excel 表头字典、正则锚点、箱号校验位、本地 SQL 与数值比对解决的环节，**100% 本地零 Token 执行**，预计节约 **50%~75% Token 消耗**，且算账与箱号校验零幻觉。
3. **双模型并行盲审防差错**：针对提单、报关、水单等“错一字赔几百美金改单费”的高敏场景，提供模块级**双模型并行盲提 + 代码逐字段归一化比对**开关，分歧项强制标红人工二选一。

### 1.2 严守 v1.0 既有严肃架构红线
- **轻量运行红线**：坚持 **PostgreSQL 16 单库（零 Redis 依赖）**、**零 Chromium 依赖**、**容器内不塞重型本地 OCR 模型**，复用现有 [`Semaphore`](../../backend/src/utils/semaphore.js) 限制并发渲染与外发请求，确保在 **1G 内存主机**上稳定运行不 OOM。
- **严肃财务与放单红线**：AI **只产出预填数据、待确认草稿与差异报告**，绝不绕过既有业务 Service 校验：
  - 严禁篡改已确认/已锁定费用（`feeStatus = locked`）及已关闭账期（`AccountingPeriod` / `periodGuard`）；
  - 外币费用入库严格走月固定汇率校验（缺汇率按既有规范抛 HTTP 400 阻断，禁止静默兜底）；
  - 严禁由 AI 自动执行最终资金核销扣款或越过放单审批（`ReleaseRecord`）。

---

## 二、整体架构总览

```mermaid
flowchart TD
    subgraph 接入层 ["1. 双入口与外部接入层"]
        UI_IN["业务页就地内嵌按钮<br/>(随模块独立开关显隐)"]
        UI_BOX["顶栏全局智能投递箱<br/>(多文件/微信文本混投)"]
        WH["Inbound Webhook 接口<br/>(企微/邮件转发/n8n 独立开关+密钥)"]
    end

    subgraph 本地漏斗 ["2. 四层本地省 Token 漏斗管线 (backend/src/domains/ai/)"]
        L1["第 1 层：SHA-256 指纹缓存 + PDF 背面条款剥离 + 图片自适应降采样"]
        L2["第 2 层：Excel 表头别名字典直解(0 Token) / 标准电子单据正则+箱号校验位预提"]
        L3["第 3 层：图文双轨组装(PDF 原生文字流 + 轻量页渲染图) & 模型分级路由"]
        L4["第 4 层：本地确定性计算引擎<br/>(交叉审单 Diff / 应付跨单 SQL 对账 / 水单凑单算法 / 双语变量模板)"]
    end

    subgraph 模型网关 ["3. 标准 OpenAI 多端点模型池 & 双模型盲审"]
        POOL["多端点模型池 (/v1/chat/completions)<br/>公网 API (DeepSeek/Qwen-VL/GPT-4o/Gemini) + 局域网免费端点 (Ollama/vLLM)"]
        DUAL["双模型并行盲提引擎<br/>Model A ∥ Model B → 代码层归一化逐字段比对"]
    end

    subgraph 确认与归档 ["4. 人机确认、沉淀与归档闭环"]
        QUEUE["分屏预填面板 / AI 待确认草稿队列<br/>(一致标绿 / 双模型分歧标红二选一 / 低置信高亮)"]
        ALIAS["人工确认顺手沉淀：客商/港口/费用别名字典 (越用越准)"]
        BIZ["既有 7 大业务域 Service 校验入库 + Document 原件自动挂载归档 + 审计与预算统计"]
    end

    UI_IN --> L1
    UI_BOX --> L1
    WH --> L1
    L1 -->|"未命中缓存"| L2
    L2 -->|"非标/扫描件或开启强制复核"| L3
    L2 -->|"100% 本地命中且无需复核"| L4
    L3 --> POOL
    POOL --> DUAL
    DUAL --> L4
    L4 --> QUEUE
    QUEUE --> ALIAS
    QUEUE --> BIZ
```

---

## 三、标准 OpenAI 多端点模型池与安全设计

### 3.1 多端点模型池 + 双默认槽位 + 模块级绑定
底层统一采用**标准 OpenAI Chat Completions 协议（`POST {baseUrl}/chat/completions`）**，仅使用跨厂商 100% 通用的 `messages`（`text` + `image_url` Base64 Data URL）、`temperature`、`max_tokens` 与 JSON 输出约束，不依赖特定厂商私有 SDK 或私有文件上传接口。

- **多供应商端点配置（`AiProvider`）**：管理员可在系统设置中添加多套端点，例如：
  - **高性价比纯文本端点**：如 `DeepSeek-V3` / `Qwen-Plus`（处理文本询价、已提取完整文字层的电子单据、Excel 陌生表头样本映射）；
  - **强多模态视觉端点**：如 `Qwen-VL-Max` / `Gemini-2.5-Flash` / `GPT-4o`（处理水单截图、扫描件、多栏框线提单/S/O）；
  - **局域网零成本端点**：如办公室内网部署的 `Ollama` / `vLLM` / `NewAPI`（可充当日常预提或“双模型复核”的零成本副模型）。
- **三级路由优先级**：
  1. 若当前模块显式绑定了 `primaryProviderId + primaryModel`，优先使用该绑定模型；
  2. 若未单独指定，按当前输入是否含图片自动回落至全局**「默认文本模型槽位」**或**「默认视觉模型槽位」**；
  3. 若当前绑定模型标记为“仅纯文本（`supportsVision = false`）”，但用户上传了纯图片或无文字层扫描 PDF，系统立即在本地前置拦截并友好提示切换视觉模型，避免无效请求扣费。

### 3.2 密钥加密与 SSRF 网络防护
- **密钥静态加密**：API Key 与 Inbound Webhook 密钥一律调用现有 [`backend/src/utils/crypto.js`](../../backend/src/utils/crypto.js)（`AES-256-GCM`，`enc:v1:...` 格式）加密存储；前端查询仅返回 `apiKeySet: true` 与末 4 位掩码 `apiKeyTail`。
- **SSRF 防护与内网模型白名单**：配置 `baseUrl` 及每次外发前统一调用现有 [`backend/src/utils/ssrf.js`](../../backend/src/utils/ssrf.js) 校验：
  - 默认阻止访问内网/环回地址；
  - 提供管理员专属开关 `allowPrivateNetwork`（结合环境变量 `AI_ALLOW_PRIVATE_BASE_URL`），开启后允许连接局域网自建推理服务（如 `192.168.x.x` / Docker 内部网段），但**永久硬编码封禁 `169.254.0.0/16`（云厂商元数据地址）**。

---

## 四、9 大业务模块全景与独立开关矩阵

每个模块均拥有**完全独立的配置项**：
1. `enabled`：**模块独立 AI 总开关**（关闭后前端对应按钮/入口彻底隐藏，后端接口返回 `403 AI_MODULE_DISABLED`）；
2. `primaryProviderId` / `primaryModel`：**主模型绑定**（留空走全局文本/视觉默认槽位）；
3. `dualVerifyEnabled`：**双模型并行复核独立开关**；
4. `secondaryProviderId` / `secondaryModel`：**复核模型绑定**（建议与主模型异构，例如“云端模型 + 另一厂商/内网模型”）；
5. `customPrompt`：**公司专属补充业务规则**（如“未写起运港默认青岛港 CNQIN”、“默认海运费币种 USD”）。

| 模块代号 | 模块名称 | 替代的传统人工动作 | 前端内嵌位置 | 入库产物与红线控制 |
|---|---|---|---|---|
| `inbox_router` | **全局智能投递箱与自动分拣** | 人工翻微信/邮件逐份打开文件辨认是什么单据、去系统搜单号再点进对应订单页面 | `MainLayout` 顶栏（`⌘K` 搜索框右侧「AI 投递箱」按钮 + 待确认角标） | 自动识别单据类型（托书/S/O/补料/水单/对账单）并按订单号/订舱号/提单号/箱号关联 `Order`，生成 `AiTask` 待确认草稿 |
| `quotation_assist` | **询价解析与智能报价** | 商务把微信乱序询价文字敲进报价单、翻运价模板、手写英文报价邮件 | `QuotationList` / `QuotationEdit` / `QuotationDetail` | 匹配 `PortMaster` 五字码与 `QuotationTemplate` 预填报价草稿；生成中英双语报价说明 |
| `order_booking_extract` | **托书建单与 S/O 订舱回填** | 操作员照着客户 PDF/Excel 托书建单；照着船公司 S/O 放舱单敲船名航次和四截时间 | `OrderList`（识托书建单）、`BookingList` 及 `OrderWorkspace` Tab 2（识 S/O 回填） | 预填新建 `Order` 表单或回填 `Booking`（船东、船名航次、订舱号、SI/VGM/截关/截港时间、免箱期、箱型箱量）；确认后原件自动归入 `Document` |
| `bl_customs_extract` | **补料 / 箱单 / 报关单证识读** | 单证员照着客户 SI 补料、箱单发票逐字敲收发货人、唛头、多箱箱封号毛重及报关草单 | `OrderWorkspace` Tab 2（箱单导入）、Tab 3（提单/报关单证）及 `CustomsList` | 预填 `BillOfLading`、`OrderContainer`（结合皮重自动推导 VGM 并校验箱号校验位）、`CustomsDeclaration` 及 HS Code 建议；原件自动归档 |
| `doc_cross_check` | **多单证交叉审单防错** | 审单员把提单确认件、客户补料、报关单、系统箱单并排摆在屏幕上逐字肉眼核对 | `OrderWorkspace` Tab 3「AI 交叉审单」抽屉、`BillOfLadingList` | **只读审单报告**：高亮标红收发货人/通知人拼写、箱封号、件数、毛重/VGM、体积、唛头、港口不一致项，支持一键以选定基准修正未锁定草稿 |
| `finance_receipt_extract` | **银行水单识别与推荐核销** | 财务看着客户发来的银行回单截图敲收款水单、去应收台账里人工翻找凑哪几笔账单 | `FinanceList` / `ReceiptAllocateDrawer`（识水单按钮） | 提取付款方抬头（查别名字典匹配 `Customer`）、币种、金额、到账日、银行流水号预填 `PaymentReceipt`；本地算法自动勾选推荐待核销应收供财务确认 |
| `finance_ap_reconcile` | **供应商跨单批量对账** | 财务月底拿着车队/报关行/船代几十行 Excel/PDF 账单逐票搜提单号核对系统应付 | `FinanceList` / `ReconciliationDashboard`「AI 应付对账」面板 | 按提单号/订舱号/箱号跨单匹配：一致标绿；系统漏录可勾选**一键批量补录为 `draft` 应付**；金额不符高亮差额（**已 `locked` 锁费或已锁账期仅报警绝不修改**） |
| `ops_alert_comm` | **预警诊断与双语催单通知** | 操作/客服每天筛查 48h 四截、免箱期与逾期账单，挨个组织中英文催补料/到港/催款话术 | `Dashboard` 预警队列卡片、`OrderWorkspace` Tab 1、`AgingAnalysis` | 默认本地双语模板 **0 Token 秒出**专业通知文案（一键复制发微信/邮件）；点「AI 定制润色」时结合该票异常上下文生成针对性话术 |
| `inbound_webhook` | **外部无人值守收单 Webhook** | 人工守着公共邮箱或企微群手动另存附件再拖进系统 | `SystemManage` 配置独立开关与 Webhook 密钥（无前台手工按钮） | 接收外部推送的文件/文本自动送入 `inbox_router` 管线落入“待确认队列”；匹配到订单自动派给对应 `ownerId`/`groupId`，未匹配进待认领池 |

---

## 五、双模型并行盲审机制（Dual-AI Consensus Engine）

当某个模块同时开启 `enabled = true` 与 `dualVerifyEnabled = true` 时，执行以下零偏见复核流程：

1. **并行盲提（无锚定效应、耗时不翻倍）**：
   - 使用 `Promise.allSettled([callModel(primary), callModel(secondary)])` 同时向主模型 A 与复核模型 B 发送相同的标准化 Schema 提取指令；
   - 两模型互不知道对方的输出，彻底杜绝“主从串行审校”中审校模型顺着错误答案附和的锚定偏见，且端到端耗时仅取决于较慢的一个模型。
2. **代码层确定性归一化比对（`consensusComparator.js`）**：
   - **数值型字段**（金额、毛重、体积、件数、单价）：剥离货币符号、千分位逗号与尾随零后按数值精确比较（如 `"USD 1,250.00"` 与 `1250` 判定为**一致**）；
   - **标识符字段**（箱号、订舱号、提单号、流水号）：去空白转大写精确比较，并叠加本地规则校验（如箱号调 `containerValidator.js` 验第 11 位校验码——若 A 通过校验位而 B 未通过，直接高亮提示 A 校验合法）；
   - **日期时间字段**：统一解析为 ISO 日期/时间戳比较（如 `2026/12/25` 与 `25-DEC-2026` 判定为**一致**）；
   - **长文本抬头/地址/品名字段**：折叠连续空白与换行、统一半角标点并忽略大小写后计算归一化相似度；完全一致标绿，存在实质字符差异（如公司名拼写、门牌号、数字不同）标为分歧。
3. **前端分歧裁决交互**：
   - **双模型一致字段**：输入框右侧带绿色校验徽标 `双模型一致`；
   - **双模型分歧字段**：输入框外框标红置顶，紧贴展示可点击胶囊 `[模型A: COSU6281920] vs [模型B: COSU6281928]`，**人工必须点选其一或手动编辑消解分歧后，「确认入库」按钮才允许提交**；
   - **单边超时降级**：若复核模型 B 网络超时失败而主模型 A 成功，任务不直接报废，而是自动标记整单为 `单模型降级（复核未完成）` 黄色警示，由人工知情确认。

---

## 六、4 层本地化省 Token 漏斗与图文双轨预处理

为兼顾**极致识别准确率**、**最低 Token 账单**与 **1G 内存主机零重型依赖**，所有输入按以下 4 层漏斗逐级过滤：

### 第 1 层：指纹去重与输入瘦身（`aiPreprocessor.js`）
1. **SHA-256 指纹缓存（0 Token）**：计算 `SHA-256(原始字节或归一化文本) + moduleCode + dualVerifyFlag + schemaVersion`，命中 `AiResultCaches`（默认有效期 7 天，可手动强制重跑）直接毫秒级返回，避免重复上传扣费。
2. **PDF 背面条款与废页剥离（省 30%~60% 输入长度）**：
   - 使用纯 JS 轻量 `pdfjs-dist` 逐页抽取原生文本层，同时检查系统设定的**单文件最大解析页数上限**（如默认前 10 页，防误传百页合同烧穿额度）；
   - 若某页命中提单背面高频法律套话特征（`TERMS AND CONDITIONS`、`CLAUSE PARAMOUNT`、`HAGUE-VISBY` 等密集段落且不含箱号/金额/港口业务锚点），直接本地剔除该页，既不拼入文本也不渲染转图。
3. **图片自适应降采样（省 50%+ Vision Token）**：
   - 对截图或需转图的 PDF 页面，在本地将长边等比约束至 `<= 1536px`，输出高对比压缩图并即刻释放内存 Buffer。

### 第 2 层：结构化与标准版式本地优先直解（`localExtractors/`）
1. **Excel / CSV「别名字典直解 + 3 行样本问表头」（省 90%+ Token）**：
   - 使用系统已安装的 `exceljs` 读取表头行，查本地 `AiAliasMappings` 匹配标准字段（如 `提单号 / B/L No / MBL` → `blNo`，`拖车费 / 集卡费` → `transport_fee`）；
   - **表头全命中**：本地代码直接遍历解析整张表数百行数据，**0 Token 完成**；
   - **含未知表头列**：仅提取**「表头行 + 前 2 行非空样本数据」**发给低价纯文本模型（仅约 150 Token），让 AI 只返回列映射 JSON，经人工首次确认后沉淀入 `AiAliasMappings`，同供应商下个月账单即永久变为 **0 Token 本地直解**。
2. **标准电子 PDF 正则锚点预提（0 Token 快提）**：
   - 内置 ISO 6346 箱号提取（`/\b[A-Z]{4}\d{7}\b/g` + [`containerValidator.js`](../../backend/src/utils/containerValidator.js) 校验位过滤误匹配）、本地 `PortMasters` 港口代码/名称字典匹配、币种金额、主流船公司电子 S/O 与银行电子回单固定标签锚点；
   - 当原生文字层清晰、核心必填字段 100% 命中且未开启该模块 `dualVerifyEnabled` 时，直接 **0 Token 输出草稿**并标注 `来源：本地规则引擎`。

### 第 3 层：图文双轨自适应与分级模型路由（`aiGateway.js`）
- **PDF 图文双轨双喂（解决货代单据最大痛点）**：
  - 传统纯 OCR 看图容易把箱号/金额里的 `0` 与 `O`、`1` 与 `I`、`8` 与 `B` 看混；而纯抽 PDF 文本流又会丢失提单多栏表格框线（把 Shipper 和 Notify 行的字串到一起）。
  - 本方案对需调视觉模型的复杂表格 PDF，**同时把「PDF 原生提取文字流」与「轻量渲染的页面图像（通过纯 npm 轻量渲染库配合 `Semaphore(1)` 串行转图，零 Chromium）」组装进同一条标准 OpenAI `messages` 请求**，在 System Prompt 中明确指示模型：**“以图像框线判定字段归属区块，以原生文字流校准字母与数字精确拼写”**。
- **纯文本优先省钱路由**：若单据为纯文本、Excel 样本或单栏文字清晰的 PDF，自动优先走低价纯文本模型（成本仅为视觉模型的 1/5 ~ 1/10）。

### 第 4 层：比对、算账、凑单、常规模板 100% 本地执行（`localEngines/`）
- **交叉审单引擎（0 Token）**：两边单据结构化后，字段比对、件毛体差值计算、箱号校验位核验、收发货人编辑距离比对 100% 由本地 Node.js 执行。
- **应付跨单对账引擎（0 Token）**：按提取出的 `blNo / bookingNo / containerNo / orderNo` 批量查 PostgreSQL 关联 `Orders` 与 `FinanceRecords`，在代码层精确计算系统未录项与金额差额。
- **水单应收凑单推荐引擎（0 Token）**：匹配客户与同币种未结清应收后，本地依次尝试：① 流水备注直命中的单号/发票号 → ② 单笔金额 100% 相等命中 → ③ 小规模未结清账单精确子集和凑单（Subset-Sum，限前 15 笔防组合爆炸）→ ④ 按账龄/到期日 FIFO 顺序推荐拆分核销方案。
- **双语通知模板引擎（0 Token）**：内置四截催补料、免箱期预警、到港通知、账单逾期催款标准中英双语模板，变量直填秒出；仅点「AI 润色」才消耗 Token。

---

## 七、“越用越准”的业务记忆、原件归档与治理风控

### 7.1 客商/港口/费用别名字典自动沉淀
- 在水单确认、托书建单、应付对账确认界面，当 AI 提取出的原始文本（例如付款人简称 `"青岛海尔海外"` 或费用名 `"港杂包干"`）未精确命中系统档案，由员工手动下拉选择了系统内的客户 `青岛海尔海外电器有限公司 (ID: 12)` 或费用科目 `port_fee` 时，界面默认勾选 **`[✓] 记住该简称映射，下次自动匹配`**。
- 确认后写入 `AiAliasMappings` 表（区分 `customer` / `supplier` / `port` / `fee_category` / `excel_header` 五类作用域）。团队用满 1~2 周后，熟客单据与固定车队账单即可实现近乎 100% 自动精准落位。

### 7.2 确认入库即自动归档原件 + 磁盘生命周期清理
- **免二次上传自动归档**：员工投递托书、S/O、补料、箱单、报关单等文件并点击「确认入库」关联到具体 `Order` 时，后端自动将该文件登记进该订单的 [`Document`](../../backend/src/controllers/documentController.js) 随附单证列表（自动归类 `bl` / `packing_list` / `invoice` / `other`），彻底省掉“录完字再去单证 Tab 传一遍附件”的重复动作；水单与对账单原件则关联留存为财务审计附件。
- **废弃草稿定时清理**：未采纳、已驳回或超过保留期（默认 `AI_TEMP_RETENTION_DAYS=14` 天）仍未确认的临时上传文件，统一接入现有 [`backend/src/services/dataRetention.js`](../../backend/src/services/dataRetention.js)（每日凌晨 `03:17` 定时任务），自动清理孤立临时文件与过期 `AiResultCaches`，防止挤占 1G 小主机磁盘。

### 7.3 预算熔断、RBAC 权限隔离、纠错审计与备份兼容
1. **全局预算熔断与防刷保护**：
   - 支持配置**每日 / 每月最大 Token 预算**与**最大调用次数上限**、**单 PDF 最大解析页数**（默认 10 页）；
   - 触达阈值后自动触发熔断（外发 AI 请求暂停，但**本地 0 Token 引擎如 Excel 字典直解、本地正则提取、本地双语模板继续正常服务**），并在系统设置与工作台顶部向管理员发出提醒。
2. **RBAC 与 `dataScope` 严格对齐**：
   - 在 [`rbac.js`](../../backend/src/seedData/rbac.js) 新增两项权限：`ai:use`（默认授予 `admin` / `manager` / `operator` / `finance`）与 `ai:manage`（仅授予 `admin`，控制模型池、密钥、模块开关、预算与 Webhook 配置）；
   - 所有订单检索、对账关联、待确认队列查询强制经过 `dataScope`（`scopedWhere`）过滤，员工只能看到和匹配自己权限范围内的订单与草稿；
   - **Inbound Webhook 归属规则**：外部推入单据若通过单号/箱号匹配到已有 `Order`，草稿自动继承该订单的 `ownerId` 与 `groupId`；未能匹配到订单的新托书/未知单据，进入 `ownerId = null` 的待认领池（由拥有对应权限的主管/操作认领）。
3. **“AI 原值 vs 人工终值”纠错审计与 ROI 看板**：
   - 每次任务保存 `aiRawOutput`（含主/复核模型各自输出）、`humanFinalOutput` 与自动计算的 `modifiedFields` 字段列表；
   - 系统设置内置「AI 效能与审计看板」：直观展示**累计处理单据数、本地 0 Token 拦截率、预估节省人工工时、Token 消耗趋势、各模块双模型分歧率与人工高频修改字段排行**（辅助管理员针对性优化模块的 `customPrompt`）。
4. **备份与部分恢复白名单同步**：
   - 所有新增数据表同步注册至 [`backend/src/services/backupModules.js`](../../backend/src/services/backupModules.js) 的 `BACKUP_MODULES.ai` 分组，确保一键全量备份与按模块恢复 100% 兼容。

---

## 八、数据模型设计（PostgreSQL / Sequelize 迁移规划）

在 `backend/migrations/` 新增标准增量迁移，包含以下 6 张核心表：

1. **`AiProviders`（标准 OpenAI 兼容端点池）**
   - `id`, `name`（如 `DeepSeek 官方` / `通义千问视觉` / `内网 Ollama`）, `baseUrl`, `apiKey`（`enc:v1:...` 密文）, `defaultModel`, `supportsVision`（Boolean）, `allowPrivateNetwork`（Boolean）, `isDefaultText`（Boolean）, `isDefaultVision`（Boolean）, `timeoutMs`（默认 `45000`）, `enabled`（Boolean）, `priority`, `timestamps`
2. **`AiModuleConfigs`（9 大模块独立开关与策略表）**
   - `id`, `moduleCode`（Unique，枚举上述 9 大模块）, `enabled`（Boolean）, `primaryProviderId`, `primaryModel`, `dualVerifyEnabled`（Boolean）, `secondaryProviderId`, `secondaryModel`, `customPrompt`（Text）, `dailyLimit`（可选模块级限额）, `configJson`（JSONB，如 Webhook 密文密钥、PDF 页数上限等）, `timestamps`
3. **`AiTasks`（AI 待确认草稿队列与任务全生命周期表）**
   - `id`, `taskNo`, `moduleCode`, `source`（`web_inline` | `web_inbox` | `webhook`）, `status`（`pending` | `processing` | `awaiting_confirm` | `confirmed` | `rejected` | `failed`）, `resolutionMode`（`local_rule` | `cache_hit` | `single_ai` | `dual_ai` | `dual_degraded`）, `originalFileName`, `storedFilePath`, `fileSha256`, `mimeType`, `matchedOrderId`, `matchedCustomerId`, `primaryOutput`（JSONB）, `secondaryOutput`（JSONB）, `mergedDraft`（JSONB）, `conflicts`（JSONB，分歧字段明细）, `humanFinalOutput`（JSONB）, `modifiedFields`（JSONB）, `archivedDocumentId`, `errorMsg`, `groupId`, `ownerId`, `confirmedBy`, `confirmedAt`, `timestamps`
4. **`AiAliasMappings`（客商/港口/费用/表头别名字典表）**
   - `id`, `scope`（`customer` | `supplier` | `port` | `fee_category` | `excel_header`）, `aliasNormalized`（归一化检索键，联合唯一索引）, `aliasRaw`, `targetId`（关联客商/港口 ID，可空）, `targetCode`（如 `port_fee` / `CNQIN` / `blNo`）, `hitCount`, `createdBy`, `timestamps`
5. **`AiUsageLogs`（Token 计量、耗时与预算熔断台账表）**
   - `id`, `taskId`, `moduleCode`, `providerId`, `model`, `role`（`primary` | `secondary` | `header_sample`）, `promptTokens`, `completionTokens`, `totalTokens`, `latencyMs`, `success`（Boolean）, `errorCode`, `userId`, `createdAt`（建按日/月聚合索引）
6. **`AiResultCaches`（SHA-256 零 Token 去重缓存表）**
   - `id`, `cacheKey`（Unique: `sha256 + moduleCode + dualFlag + schemaVer`）, `resultJson`（JSONB）, `hitCount`, `expiresAt`, `timestamps`

---

## 九、API 接口契约规划（`backend/src/domains/ai/`）

挂载于全局鉴权链之后（仅 `/api/ai/webhooks/inbound` 使用独立 HMAC / Bearer Webhook 密钥鉴权并挂载专用限流器）：

| 方法与路径 | 权限要求 | 说明 |
|---|---|---|
| `GET /api/ai/runtime-config` | 登录用户 | 返回当前开启的模块开关列表（供前端动态显隐各业务页 AI 按钮与顶栏投递箱角标，不暴露任何密钥与后台参数） |
| `GET /api/ai/providers` / `POST` / `PUT /:id` / `DELETE /:id` | `ai:manage` | 多端点模型池增删改查與默认文本/视觉槽位设定 |
| `POST /api/ai/providers/test` | `ai:manage` | 连通性与 Vision 能力实测（支持未落库参数直测） |
| `GET /api/ai/modules` / `PUT /api/ai/modules/:code` | `ai:manage` | 9 大模块独立开关、主/复核模型绑定、双模型开关、模块补充 Prompt 及全局预算阈值保存 |
| `POST /api/ai/extract` | `ai:use` | 业务页就地提交（支持上传文件或纯文本 + `moduleCode` + 可选 `orderId`），经过 4 层漏斗与可选双模型盲审返回结构化草稿与分歧列表 |
| `POST /api/ai/inbox/upload` | `ai:use` | 顶栏全局智能投递箱多文件/文本批量混投，后台排队分拣并自动匹配订单 |
| `GET /api/ai/tasks` / `GET /api/ai/tasks/:id` | `ai:use` + `dataScope` | 查询待确认草稿队列与单笔任务原件预览 + A/B 模型对比详情 |
| `POST /api/ai/tasks/:id/confirm` | `ai:use` + 对应域写权限 | 提交人工确认/消解分歧后的最终 JSON：调用既有业务域 Service 正式入库、自动挂载 `Document` 原件归档、沉淀勾选的 `AiAliasMappings`、记录 `modifiedFields` 审计 |
| `POST /api/ai/tasks/:id/reject` | `ai:use` | 驳回/废弃草稿（标记待清理） |
| `POST /api/ai/cross-check` | `ai:use` | 单票多单证交叉审单（提取待审附件并与系统 `Order` / `BillOfLading` / `OrderContainer` / `CustomsDeclaration` 做本地确定性 Diff） |
| `POST /api/ai/finance/reconcile-ap` | `ai:use` + 财务权限 | 上传供应商月结账单（Excel/PDF），执行本地字典/样本解析 + 跨单 SQL 应付对账，返回一致/漏录/差额清单及批量补录 `draft` 应付入口 |
| `POST /api/ai/webhooks/inbound` | 独立 Webhook 密钥 | 外部无人值守收单接口（校验 `inbound_webhook` 模块开启及签名密钥，自动入队分拣） |
| `GET /api/ai/analytics` & `GET /api/ai/aliases` | `ai:manage` | 用量/预算状态、本地 0 Token 拦截率、省时看板、纠错审计日志及别名字典管理 |

---

## 十、分阶段实施路线图（4 期交付计划）

### Phase 1：AI 核心基座、多端点模型池、4 层省 Token 管线与系统管理台
- 完成 6 张数据库表迁移、`backupModules.js` 注册、`dataRetention.js` 临时文件与缓存清理接入、`rbac.js` 权限种子。
- 实现标准 OpenAI 协议适配器（文本 + `image_url`）、`crypto.js` 密钥加密、`ssrf.js` 内网白名单开关、预算熔断守卫、`Semaphore` 并发控制。
- 实现第 1~3 层通用预处理（SHA-256 缓存、`pdfjs-dist` 文本提取与废页裁剪、轻量转图、双模型并行盲提与 `consensusComparator.js` 归一化比对器）。
- 前端在 `SystemManage` 完成「AI 模型池、9 大模块独立开关与双模型配置、预算风控与效能看板」管理页，并实现 `useAiConfigStore` 控制全站按钮显隐。

### Phase 2：操作与单证替身（托书建单、S/O 回填、补料箱单报关识读、交叉审单与自动归档）
- 落地 `order_booking_extract`、`bl_customs_extract`、`doc_cross_check` 三大核心作业模块及标准电子 S/O 本地正则快提器、Excel 箱单本地直解器。
- 前端封装通用组件 `<AiReviewSplitDrawer />`（左侧 PDF/图片/原文高亮预览，右侧表单预填 + 双模型分歧二选一胶囊 + 别名记忆勾选），嵌入 `OrderList`、`BookingList`、`CustomsList` 与 `OrderWorkspace`（Tab 2 / Tab 3）。
- 打通确认入库后自动挂载 `Document` 单证附件库闭环。

### Phase 3：财务智能助理（银行水单识别凑单 + 供应商月结大表跨单对账）
- 落地 `finance_receipt_extract`（水单提取 + 客户别名匹配 + 本地应收精确/子集和/FIFO 凑单推荐算法），嵌入 `FinanceList` 与 `ReceiptAllocateDrawer`。
- 落地 `finance_ap_reconcile`（Excel 0 Token 表头别名直解 / 3 行样本映射 + PDF 账单解析 + 跨单 SQL 应付比对 + 一键批量补录 `draft` 应付 + 锁费/锁账期硬保护），嵌入 `FinanceList` / `ReconciliationDashboard`。

### Phase 4：全局智能投递箱、无人值守 Webhook、询价与预警双语助手
- 落地 `inbox_router`（顶栏投递入口 + 待确认队列抽屉/工作台）与 `inbound_webhook`（外部推送入队 + 按订单自动派发负责人/待认领池）。
- 落地 `quotation_assist`（微信询价解析匹配港口与报价模板）与 `ops_alert_comm`（本地 0 Token 中英双语催单模板 + 按需 AI 润色）。
- 补齐单元与集成测试（覆盖双模型分歧比对、本地 0 Token 漏斗拦截、预算熔断、锁费/汇率红线不被绕过、`dataScope` 权限隔离）。
