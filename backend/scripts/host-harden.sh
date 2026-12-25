#!/usr/bin/env bash
# Ubuntu/Debian 宿主机一键安全加固脚本（货代系统单团队生产服务器）
# 用法：sudo bash backend/scripts/host-harden.sh [SSH_PORT]
set -euo pipefail

SSH_PORT="${1:-22}"
echo "==> 开始宿主机安全加固（SSH 端口: ${SSH_PORT}）"

# 1. 更新系统与安装基础安全工具
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ufw fail2ban unattended-upgrades

# 2. 启用自动安全补丁
dpkg-reconfigure -f noninteractive unattended-upgrades || true

# 3. SSH 加固：禁用 root 密码登录、仅允许密钥认证
SSHD_DROPIN="/etc/ssh/sshd_config.d/99-freight-harden.conf"
cat > "${SSHD_DROPIN}" <<EOF
PermitRootLogin prohibit-password
PasswordAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
X11Forwarding no
EOF
if sshd -t; then
  systemctl reload ssh || systemctl reload sshd || true
  echo "  [OK] SSH 密钥登录策略已生效"
else
  rm -f "${SSHD_DROPIN}"
  echo "  [WARN] sshd -t 校验未通过，已回滚配置"
fi

# 4. fail2ban 保护 SSH
cat > /etc/fail2ban/jail.d/freight-sshd.local <<EOF
[sshd]
enabled = true
port = ${SSH_PORT}
maxretry = 5
bantime = 1h
findtime = 10m
EOF
systemctl enable --now fail2ban

# 5. UFW 防火墙（默认拒绝入站，仅放行 SSH / HTTP / HTTPS）
ufw default deny incoming
ufw default allow outgoing
ufw allow "${SSH_PORT}/tcp" comment "SSH"
ufw allow 80/tcp comment "HTTP"
ufw allow 443/tcp comment "HTTPS"
ufw --force enable

echo "==> 宿主机加固完成！当前防火墙状态："
ufw status verbose
