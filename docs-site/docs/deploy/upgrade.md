# 升级迁移

## 两条路径（重要）

| 场景 | 命令 | 说明 |
|------|------|------|
| 首次初始化 / 演示重置 | `npm run seed` | **会清库重建**（force sync），生产禁用 |
| 生产升级 | `npm run db:migrate` | 增量迁移，保留数据 |

## 升级步骤

```bash
cd backend
git pull                       # 拉取新代码
npm install                    # 新依赖
npm run db:migrate             # 应用新迁移（backend/migrations/）
npm run dev                    # 或 docker compose 重建
```

## 迁移文件

`backend/migrations/` 按递增序号命名，当前 12 个：

```
0001-v1-baseline-schema.js                         v1.0 基线表结构
0002-v1-seed-reference.js                          参考数据与 RBAC 种子
0003-onboarding-state.js                           首次初始化向导状态
0004-ai-automation-schema.js                       AI 智能抽取基础表
0005-v1.1-single-team-upgrade.js                   单团队生产级升级（pg_trgm/外键/JSONB/IM/水单核销）
0006-v1.2-role-workbenches-and-module-assembly.js  分角色工作台与模块装配中心
0007-commission-rebate.js                          销售佣金与返佣
0008-accounting-period-year-close-and-change-orders.js 会计关账锁、年结与费用变更单
0009-vat-auto-invoicing.js                         数电票自动开票与税目配置
0010-port-facilities-and-qingdao-master.js         港口/场站设施与青岛港主数据
0011-depot-sync-connectors-and-logs.js             场站同步连接器与流水日志
0012-automation-center.js                          业务自动化中心（AutomationRules/RunLogs）
```

## 升级注意

- 迁移只追加，不修改已执行文件（改历史迁移 = 生产环境灾难）
- 新功能如失败，先看 `npm run db:migrate` 输出；回退用 `npm run db:migrate:undo`
- 大版本升级前先备份（见《备份恢复》）
