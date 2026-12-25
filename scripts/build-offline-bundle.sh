#!/usr/bin/env bash
set -euo pipefail

# 构建纯内网 Linux AMD64 离线交付包（含 PostgreSQL 16 + 前后端生产镜像 + 安装/升级脚本）
VERSION="${1:-v2.0.0}"
OUT_DIR="dist-offline/${VERSION}"
BUNDLE_NAME="freight-system-${VERSION}-linux-amd64.tar.gz"

echo "[1/4] 构建前后端生产镜像 (${VERSION})..."
docker build -t "freight-system-backend:${VERSION}" ./backend
docker build -t "freight-system-frontend:${VERSION}" ./frontend

echo "[2/4] 拉取基础数据库与 HTTPS 网关镜像..."
docker pull postgres:16-alpine
docker pull caddy:2-alpine

echo "[3/4] 导出离线镜像包与编排脚本..."
rm -rf "${OUT_DIR}"
mkdir -p "${OUT_DIR}/images" "${OUT_DIR}/scripts" "${OUT_DIR}/frontend"
docker save \
  "freight-system-backend:${VERSION}" \
  "freight-system-frontend:${VERSION}" \
  "postgres:16-alpine" \
  "caddy:2-alpine" \
  | gzip -9 > "${OUT_DIR}/images/freight-images-${VERSION}.tar.gz"

cp docker-compose.commercial.yml "${OUT_DIR}/"
cp .env.example "${OUT_DIR}/"
cp LICENSE "${OUT_DIR}/"
cp COMMERCIAL-LICENSE.md "${OUT_DIR}/"
cp frontend/Caddyfile "${OUT_DIR}/frontend/"
cp scripts/install-offline.sh "${OUT_DIR}/scripts/"
cp scripts/upgrade-offline.sh "${OUT_DIR}/scripts/"
chmod +x "${OUT_DIR}/scripts/"*.sh

echo "[4/4] 打包离线交付归档 ${BUNDLE_NAME}..."
tar -czf "dist-offline/${BUNDLE_NAME}" -C dist-offline "${VERSION}"
echo "完成: dist-offline/${BUNDLE_NAME}"
