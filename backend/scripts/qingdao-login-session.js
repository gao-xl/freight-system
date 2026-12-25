'use strict';

// 本地人工辅助登录脚本：启动可见浏览器供管理员本人登录云港通 / 陆海通并导出 Cookie
// 合规声明：本脚本绝不破解、识别或绕过任何验证码；验证码与二次验证须由账号持有人本人完成。
// 用法：node scripts/qingdao-login-session.js yungangtong | luhaitong
const readline = require('readline');

const TARGETS = {
  yungangtong: { name: '云港通', url: 'https://www.qingdao-port.net' },
  luhaitong: { name: '陆海通', url: 'https://www.sdland-sea.com' },
};

function printManualGuide(target) {
  console.log(`\n[手工导出 ${target.name} Cookie 指南]`);
  console.log(`1. 在本地 Chrome / Edge 浏览器打开：${target.url}`);
  console.log('2. 使用您的企业账号手动完成登录与安全验证');
  console.log('3. 按 F12 打开开发者工具 → Network（网络）面板 → 点击任意已登录接口请求');
  console.log('4. 在 Request Headers 中复制 Cookie 请求头的值');
  console.log(
    '5. 进入 freight-system「公司设置 → 场站对接配置」粘贴保存（系统将使用 AES-256-GCM 加密存储）\n'
  );
}

function waitForEnter(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(prompt, () => {
      rl.close();
      resolve();
    })
  );
}

async function main() {
  const key = (process.argv[2] || 'yungangtong').toLowerCase();
  const target = TARGETS[key];
  if (!target) {
    console.error('参数错误，支持：yungangtong 或 luhaitong');
    process.exit(1);
  }

  let playwright;
  try {
    playwright = require('playwright');
  } catch {
    console.log('未检测到本地 playwright 依赖（此为可选依赖，不影响系统其他功能）。');
    console.log('如需使用可见浏览器辅助导出，可先安装：npm install -D playwright');
    printManualGuide(target);
    return;
  }

  const browser = await playwright.chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  console.log(`已打开可见浏览器，请手动登录 ${target.name} (${target.url}) 并完成验证...`);
  await page.goto(target.url, { waitUntil: 'domcontentloaded' });
  await waitForEnter('完成登录后，请回到本终端按 Enter 导出当前会话 Cookie：');

  const cookies = await context.cookies();
  const headerValue = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  console.log(
    `\n共读取 ${cookies.length} 条 Cookie。请将下方字符串粘贴至系统「场站对接配置 → 会话 Cookie」：\n`
  );
  console.log(headerValue);
  console.log('\n注意：请勿将 Cookie 提交到 Git 或分享给他人。\n');
  await browser.close();
}

main().catch((err) => {
  console.error('辅助登录脚本异常：', err.message);
  process.exit(1);
});
