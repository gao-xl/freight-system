# Freight System v1.0 文档索引

> 本文档目录与 v1.0 主干代码保持 100% 同步。早期全量探索模块与历史方案文档均已归档在 Git 分支 / 标签 `archive/pre-v1-full` 中。

## 核心文档列表

1. [架构设计与 UI 规范](./ARCHITECTURE.md) —— 海运整箱（FCL）聚焦范围、后端 7 域分层、前端 11 项菜单分区、单票 5 工作区及 Light/Dark 双主题设计。
2. [v1.0 API 接口手册](./API.md) —— 订单/箱单/提单预填、费用单价数量与锁费、水单跨单拆分核销、放单审批与撤销/交付、4 类固定 PDF 导出接口。
3. [安全模型与 RBAC 权限](./SECURITY-RBAC.md) —— 4 大业务角色、数据隔离范围（dataScope）、费用与放单防篡改约束、审计日志。
4. [部署与运维指南](./OPERATIONS.md) —— Docker Compose + PostgreSQL 一键启动、基准迁移、样单初始化、`pdfkit` 字体及备份恢复演练步骤。

## UI 设计原型

- [v1.0-ui-prototype.html](./plans/v1.0-ui-prototype.html) —— 飞书/Notion 通透风 Light + Dark 双色语义原型参考。
