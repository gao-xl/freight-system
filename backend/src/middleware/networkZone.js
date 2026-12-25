'use strict';

const net = require('net');
const config = require('../config');

function normalizeIp(raw) {
  if (!raw) return '';
  let ip = String(raw).trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  // 剥离带端口的 IPv4（如 1.2.3.4:5678）
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

// Docker 默认容器网桥段 172.16.0.0/12（172.16.x.x ~ 172.31.x.x）
// 铁律：严禁把该宽泛网段自动视作办公内网，防止宿主机反代未正确传递真实 IP 时把全网公网黑客误判为内网！
function isDockerBridgeRange(ip) {
  const num = ipv4ToInt(ip);
  if (num === null) return false;
  const base = ipv4ToInt('172.16.0.0');
  const mask = (~0 << (32 - 12)) >>> 0;
  return (num & mask) >>> 0 === (base & mask) >>> 0;
}

function matchCidr(ip, cidrRule) {
  const rule = String(cidrRule || '').trim();
  if (!rule) return false;
  if (!rule.includes('/')) {
    return ip === normalizeIp(rule);
  }
  const [subnet, bitsStr] = rule.split('/');
  const bits = Number(bitsStr);
  if (net.isIPv4(ip) && net.isIPv4(subnet) && Number.isInteger(bits) && bits >= 0 && bits <= 32) {
    // 禁止宽泛放行 172.16.0.0/12 ~ /24 等 Docker 网桥段（除非显式 /32 单机白名单）
    if (isDockerBridgeRange(subnet) && bits < 32) return false;
    const ipNum = ipv4ToInt(ip);
    const subNum = ipv4ToInt(subnet);
    if (ipNum === null || subNum === null) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (ipNum & mask) >>> 0 === (subNum & mask) >>> 0;
  }
  return false;
}

function isIntranetIp(rawIp, customCidrs) {
  const ip = normalizeIp(rawIp);
  if (!ip) return false;
  if (ip === '::1' || ip === '127.0.0.1') return true;
  if (isDockerBridgeRange(ip)) {
    // 仅当管理员显式配置了该精确 /32 IP 时才允许，否则一律按公网反代网关对待
    const list = Array.isArray(customCidrs) ? customCidrs : config.intranetCidrs || [];
    return list.some((r) => r === ip || r === `${ip}/32`);
  }
  const cidrs = Array.isArray(customCidrs) ? customCidrs : config.intranetCidrs || [];
  return cidrs.some((cidr) => matchCidr(ip, cidr));
}

// 仅信任 Express 基于 trust proxy 解析出的 req.ip（或 socket.remoteAddress），绝不手拆伪造的 X-Forwarded-For 首段或客户端 X-Network-Zone
function resolveClientIp(req) {
  return normalizeIp(req.ip || req.socket?.remoteAddress || '');
}

function networkZoneMiddleware(req, res, next) {
  // 主动剥离客户端可能伪造的内部头部
  delete req.headers['x-network-zone'];
  const clientIp = resolveClientIp(req);
  req.clientIp = clientIp;
  req.networkZone = isIntranetIp(clientIp) ? 'intranet' : 'public';
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}

module.exports = {
  normalizeIp,
  isDockerBridgeRange,
  matchCidr,
  isIntranetIp,
  resolveClientIp,
  networkZoneMiddleware,
};
