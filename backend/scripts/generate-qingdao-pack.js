'use strict';

// 离线生成青岛港主数据标准导入包（Excel + JSON + README）
// 用法：node scripts/generate-qingdao-pack.js
const fs = require('fs');
const path = require('path');
const {
  exportQingdaoSplitBuffers,
  buildQingdaoPackJson,
} = require('../src/services/qingdaoPresetService');

const OUT_DIR = path.resolve(__dirname, '../data/qingdao-port-pack');

function buildReadme(pack) {
  const { meta, counts } = pack;
  return `# 青岛港主数据标准导入包 (${meta.version})

> 生成日期：${meta.updatedAt} ｜ 适用港口：${meta.portName}（${meta.portCode}）

${meta.description}

## 一、文件清单与用途

| 文件名 | 内容说明 | 条数 | 对接入口 |
| --- | --- | ---: | --- |
| \`01-qingdao-ports.xlsx\` | 主力航线港口（UN/LOCODE、中英文名、国家、航线区） | ${counts.ports} | 批量导入中心 → 港口主数据（\`POST /api/import/port\`） |
| \`02-qingdao-terminals-depots-customs.xlsx\` | 青岛港集装箱码头（${counts.terminals}）+ 常用场站/堆场（${counts.depots}）+ 海关关区代码（${counts.customsDistricts}） | ${counts.terminals + counts.depots + counts.customsDistricts} | 批量导入中心 → 码头/场站/关区（\`POST /api/import/facility\`） |
| \`03-qingdao-carriers-suppliers.xlsx\` | 青岛港常用船公司（含 4 位 SCAC 编码） | ${counts.carriers} | 批量导入中心 → 供应商（\`POST /api/import/supplier\`） |
| \`qingdao-port-master-pack-all.xlsx\` | 全量 6 工作表汇总包（含 ${counts.feeTemplates} 套青岛港 FCL 本地港杂费模板参考） | ${counts.ports + counts.terminals + counts.depots + counts.customsDistricts + counts.carriers + counts.feeTemplates} 项/套 | 人工查阅、留档或系统导出复核 |
| \`qingdao-port-master-pack.json\` | 全量结构化 JSON 数据 | 同上 | 外部系统对接、云港通/陆海通 Playwright 自动化脚本引用 |

## 二、导入方式（二选一）

### 方式 A：系统内一键幂等引入（推荐）
1. 登录系统并执行数据库迁移（确保已运行 \`0010-port-facilities-and-qingdao-master\`）。
2. 进入 **「公司设置 → 港口管理」**、**「公司设置 → 码头/场站/关区」** 或 **「批量导入中心」**。
3. 点击 **「一键引入青岛港数据包」**，勾选需要引入的模块并确认。
4. 重复执行会自动按编码/名称幂等跳过，不会产生重复记录。

### 方式 B：使用本目录 Excel 分表上传
1. 进入 **「批量导入中心」**。
2. 分别切换至「港口主数据」「码头/场站/关区」「供应商」Tab。
3. 上传对应分表文件（\`01-*.xlsx\` / \`02-*.xlsx\` / \`03-*.xlsx\`）即可批量入库。

## 三、重要口岸与合规说明

${meta.notes.map((n, i) => `${i + 1}. ${n}`).join('\n')}

## 四、常用关区代码速查

| 代码 | 关区名称 | 状态 | 备注 |
| --- | --- | --- | --- |
| \`4218\` | 青岛前湾港/开发区海关 | 启用 | 前湾港区统一关区代码（对应港口码 \`CNQGD\`） |
| \`4227\` | 黄岛海关 | 启用 | 西海岸新区及董家口口岸监管 |
| \`4210\` | 青岛前湾保税港区海关 | 启用 | 保税港区/综合保税区业务 |
| \`4200\` | 青岛海关本级 | 启用 | 关区总代码 |
| \`4220\` | 青岛胶东机场海关 | 启用 | 空运口岸报关 |
| \`4258\` | 青岛前湾港（历史兼容码） | 默认停用 | 已切换至 \`4218\`，仅用于历史单据对照 |
| \`4201\` | 烟台海关 | 启用 | 山东半岛联动口岸 |
`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const buffers = await exportQingdaoSplitBuffers();
  const packJson = buildQingdaoPackJson();

  const writes = [
    ['01-qingdao-ports.xlsx', buffers.ports],
    ['02-qingdao-terminals-depots-customs.xlsx', buffers.facilities],
    ['03-qingdao-carriers-suppliers.xlsx', buffers.carriers],
    ['qingdao-port-master-pack-all.xlsx', buffers.all],
    [
      'qingdao-port-master-pack.json',
      Buffer.from(`${JSON.stringify(packJson, null, 2)}\n`, 'utf8'),
    ],
    ['README.md', Buffer.from(buildReadme(packJson), 'utf8')],
  ];

  for (const [name, content] of writes) {
    fs.writeFileSync(path.join(OUT_DIR, name), content);
    console.log(`[QINGDAO-PACK] 已生成 ${name} (${content.length} bytes)`);
  }
  console.log(`[QINGDAO-PACK] 完成，输出目录：${OUT_DIR}`);
  console.log('[QINGDAO-PACK] 统计：', packJson.counts);
}

main().catch((err) => {
  console.error('[QINGDAO-PACK] 生成失败：', err);
  process.exit(1);
});
