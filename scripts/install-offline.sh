#!/usr/bin/env bash
set -euo pipefail

# 客户 Linux 主机离线一键安装脚本
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${APP_DIR}"

IMAGE_TAR=$(ls -1 images/freight-images-*.tar.gz 2>/dev/null | head -n 1 || true)
if [[ -z "${IMAGE_TAR}" ]]; then
  echo "错误：未找到 images/freight-images-*.tar.gz"
  exit 1
fi

echo "[1/4] 导入离线 Docker 镜像: ${IMAGE_TAR}..."
docker load -i "${IMAGE_TAR}"

echo "[2/4] 初始化持久化目录与 .env..."
mkdir -p data/uploads data/logs data/backups data/license
if [[ ! -f .env ]]; then
  cp .env.example .env
  RAND_JWT=$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  RAND_DB=$(openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
  sed -i "s/^JWT_SECRET=.*/JWT_SECRET=${RAND_JWT}/" .env
  sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=${RAND_DB}/" .env
  echo "已自动生成随机高强度 JWT_SECRET 与 DB_PASSWORD，请妥善保存 .env"
fi

echo "[3/4] 启动 PostgreSQL 与应用容器..."
docker compose -f docker-compose.commercial.yml up -d

echo "[4/4] 等待就绪探针通过..."
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/api/health/ready >/dev/null 2>&1; then
    echo "安装成功！请访问 http://<服务器IP>:8080 完成首次管理员初始化。"
    exit 0
  fi
  sleep 2
done
echo "警告：就绪探针尚未通过，请执行 docker compose -f docker-compose.commercial.yml logs -f backend 排查。"
exit 1
