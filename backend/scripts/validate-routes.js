'use strict';

// 路由表校验工具（统一入口收敛）：
// 按 server.js 的真实挂载流程（routes/index.js 全局中间件 + ModuleRegistry.load/mountRoutes）
// 构建路由器，枚举全部业务路由，校验：
//   1) 无重复注册 —— 同 method+path 二次注册，后者永远不可达；
//   2) 无参数遮蔽 —— 先注册的参数路由吞掉后注册的字面量路由（如 /users/:id 先于 /users/me），
//      输出「顺序敏感对」清单；配合 --compare 做重构前后等价性验证。
// 用法：
//   node scripts/validate-routes.js                          校验并输出统计
//   node scripts/validate-routes.js --dump snapshot.json      校验 + 导出快照
//   node scripts/validate-routes.js --compare a.json b.json   对比两份快照的路由解析行为

const path = require('path');
const fs = require('fs');

function buildRouteTable() {
  // 与 server.js 完全一致的挂载顺序：先 require（全局中间件链 + 直挂路由），
  // 再扫描注册模块并挂载 autoMount !== false 的模块路由。
  const routes = require('../src/routes');
  const { ModuleRegistry } = require('../src/core/moduleRegistry');
  const { guard } = require('../src/middleware/auth');

  ModuleRegistry.load(path.resolve(__dirname, '../src/modules'));
  ModuleRegistry.mountRoutes(routes, { guard });
  return collectRoutes(routes);
}

// Express 4 的 layer.path 是运行时属性（初始 undefined），route 定义路径在 layer.route.path；
// use 挂载的子 router 不保存原始前缀字符串，只能从 layer.regexp.source 反推。
function mountPrefix(layer) {
  const { regexp, keys = [] } = layer;
  if (!regexp) return '';
  if (regexp.fast_slash) return '';
  if (regexp.fast_star) return '/*';
  let body = regexp.source.replace(/^\^/, '');
  // 去掉 use 挂载的尾部「\/?(?=\/|$)」或行尾「$」锚
  body = body.replace(/\\\/\?\(\?=\\\/\|\|\$\)$/, '');
  body = body.replace(/\$$/, '');
  let ki = 0;
  body = body.replace(/\(\?:\/\(\[\^\/\]\+\?\)\)\??/g, () => `/:${(keys[ki++] || {}).name || '?'}`);
  body = body.replace(/\\\//g, '/');
  body = body.replace(/\\(.)/g, '$1');
  return body;
}

function collectRoutes(router, prefix = '', out = []) {
  for (const layer of router.stack || []) {
    if (layer.route) {
      const methods = [...new Set(layer.route.stack.map((l) => (l.method || 'all').toUpperCase()))];
      const last = layer.route.stack[layer.route.stack.length - 1];
      const handler = last && last.handle ? last.handle.name : '';
      const full = joinPath(prefix, layer.route.path);
      for (const method of methods) out.push({ method, path: full, handler });
    } else if (layer.handle && Array.isArray(layer.handle.stack)) {
      collectRoutes(layer.handle, joinPath(prefix, mountPrefix(layer)), out);
    }
  }
  return out;
}

function joinPath(a, b) {
  const left = a && a !== '/' ? a.replace(/\/+$/, '') : '';
  const right = b && b !== '/' ? b : '';
  return `${left}${right}` || '/';
}

function segments(p) {
  return p.split('/').filter(Boolean);
}

function isParam(seg) {
  return seg.startsWith(':');
}

// 两个模式是否可能匹配同一请求（同段数且逐段可匹配：字面量相等或任一方为参数段）
function overlap(a, b) {
  const sa = segments(a);
  const sb = segments(b);
  if (sa.length !== sb.length) return false;
  for (let i = 0; i < sa.length; i++) {
    if (!isParam(sa[i]) && !isParam(sb[i]) && sa[i] !== sb[i]) return false;
  }
  return true;
}

// 每条路由的「实际命中者」：与其同 method 且模式重叠的最早注册路由。
// 重构前后若每条路由的命中者一致，则路径解析行为完全等价。
function withWinners(list) {
  return list.map((r, idx) => {
    for (let i = 0; i < idx; i++) {
      if (list[i].method === r.method && overlap(list[i].path, r.path)) {
        return { ...r, winner: `${list[i].method} ${list[i].path} -> ${list[i].handler}` };
      }
    }
    return { ...r, winner: 'self' };
  });
}

function validate(list) {
  const errors = [];
  const warnings = [];
  const seen = new Map();
  for (const r of list) {
    const key = `${r.method} ${r.path}`;
    if (seen.has(key)) {
      errors.push(`重复注册: ${key}（首次 handler=${seen.get(key)}，被遮蔽 handler=${r.handler}）`);
    } else {
      seen.set(key, r.handler);
    }
  }
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (list[i].method !== list[j].method) continue;
      if (list[i].path === list[j].path) continue;
      if (overlap(list[i].path, list[j].path)) {
        warnings.push(
          `顺序敏感: [${i}] ${list[i].method} ${list[i].path} 先于 [${j}] ${list[j].method} ${list[j].path}`
        );
      }
    }
  }
  return { errors, warnings };
}

function compare(before, after) {
  const problems = [];
  const key = (r) => `${r.method} ${r.path} -> ${r.handler}`;

  const beforeKeys = new Set(before.map(key));
  const afterKeys = new Set(after.map(key));
  for (const k of beforeKeys) if (!afterKeys.has(k)) problems.push(`路由丢失: ${k}`);
  for (const k of afterKeys) if (!beforeKeys.has(k)) problems.push(`路由新增: ${k}`);

  const bw = withWinners(before);
  const aw = withWinners(after);
  const bMap = new Map(bw.map((r) => [key(r), r]));
  for (const r of aw) {
    const b = bMap.get(key(r));
    if (b && b.winner !== r.winner) {
      problems.push(`解析行为变化: ${key(r)} 命中者 ${b.winner} → ${r.winner}`);
    }
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  const dumpIdx = args.indexOf('--dump');
  const cmpIdx = args.indexOf('--compare');

  if (cmpIdx !== -1) {
    const before = JSON.parse(fs.readFileSync(args[cmpIdx + 1], 'utf8'));
    const after = JSON.parse(fs.readFileSync(args[cmpIdx + 2], 'utf8'));
    const problems = compare(before, after);
    if (problems.length) {
      console.error(`[ROUTE-COMPARE] 发现 ${problems.length} 处行为差异:`);
      problems.forEach((p) => console.error(`  - ${p}`));
      process.exit(1);
    }
    console.log(`[ROUTE-COMPARE] 等价性验证通过：${after.length} 条路由，集合与解析行为均一致`);
    return;
  }

  const list = buildRouteTable();
  const { errors, warnings } = validate(list);

  console.log(`[ROUTES] 业务路由总数: ${list.length}`);
  const methods = {};
  for (const r of list) methods[r.method] = (methods[r.method] || 0) + 1;
  console.log(
    `[ROUTES] 按方法分布: ${Object.entries(methods)
      .map(([m, c]) => `${m}=${c}`)
      .join(' ')}`
  );

  if (warnings.length) {
    console.log(
      `[ROUTES] 顺序敏感对 ${warnings.length} 处（字面量需先于参数路由注册，已列出的顺序即当前生效顺序）:`
    );
    warnings.forEach((w) => console.log(`  - ${w}`));
  } else {
    console.log('[ROUTES] 无顺序敏感对');
  }

  if (dumpIdx !== -1) {
    fs.writeFileSync(args[dumpIdx + 1], JSON.stringify(list, null, 2));
    console.log(`[ROUTES] 快照已导出: ${args[dumpIdx + 1]}`);
  }

  if (errors.length) {
    console.error(`[ROUTES] 校验失败，${errors.length} 处问题:`);
    errors.forEach((e) => console.error(`  - ${e}`));
    process.exit(1);
  }
  console.log('[ROUTES] 校验通过：无重复注册');
}

main();
