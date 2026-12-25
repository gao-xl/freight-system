#!/usr/bin/env node
'use strict';

// 离线 Ed25519 License 签发与验证命令行工具（供发行方使用）
// 用法：
//   node scripts/license-tool.js keygen
//   node scripts/license-tool.js sign --key private.pem --customer "某某国际物流有限公司" --seats 10 --days 365 --white-label
//   node scripts/license-tool.js verify --token FSL1.xxx.yyy [--pub public.pem]

const crypto = require('crypto');
const fs = require('fs');
const { signLicensePayload, verifyLicenseToken } = require('../src/core/license/licenseVerifier');

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];

  if (cmd === 'keygen') {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    process.stdout.write('# === Ed25519 Private Key (KEEP OFFLINE & SECRET) ===\n');
    process.stdout.write(privateKey);
    process.stdout.write('\n# === Ed25519 Public Key (Embed in licenseVerifier.js) ===\n');
    process.stdout.write(publicKey);
    return;
  }

  if (cmd === 'sign') {
    if (!args.key || !fs.existsSync(args.key)) {
      throw new Error('请通过 --key 指定有效的 Ed25519 私钥 PEM 文件路径');
    }
    if (!args.customer) {
      throw new Error('请通过 --customer 指定授权企业名称');
    }
    const privateKeyPem = fs.readFileSync(args.key, 'utf8');
    const days = args.days !== undefined ? Number(args.days) : 365;
    const expiresAt =
      Number.isFinite(days) && days > 0
        ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
        : null;
    const token = signLicensePayload(
      {
        customerName: args.customer,
        edition: 'commercial',
        maxSeats: args.seats ? Number(args.seats) : 10,
        whiteLabel: Boolean(args['white-label']),
        brandName: args.brand || 'Logix Lite',
        graceDays: args.grace !== undefined ? Number(args.grace) : 15,
        expiresAt,
      },
      privateKeyPem
    );
    process.stdout.write(`${token}\n`);
    return;
  }

  if (cmd === 'verify') {
    if (!args.token) {
      throw new Error('请通过 --token 指定待校验授权码');
    }
    const publicKeyPem = args.pub ? fs.readFileSync(args.pub, 'utf8') : undefined;
    const state = verifyLicenseToken(args.token, { publicKeyPem });
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    return;
  }

  process.stderr.write(
    '用法:\n' +
      '  node scripts/license-tool.js keygen\n' +
      '  node scripts/license-tool.js sign --key <private.pem> --customer <name> --seats <N> [--days <365>] [--white-label] [--brand <name>] [--grace <15>]\n' +
      '  node scripts/license-tool.js verify --token <FSL1...> [--pub <public.pem>]\n'
  );
  process.exit(1);
}

main();
