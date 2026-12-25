#!/usr/bin/env bash
set -euo pipefail

# 零事故离线升级脚本：升级前强制全量 pg_dump 快照 -> 切换镜像 -> 健康探针校验 -> 失败自动回滚
NEW_TAG="${1:-}"
if [[ -z "${NEW_TAG}" ]]; then
  echo "用法: ./scripts/upgrade-offline.sh <new-image-tag> [image-tar.gz]"
  exit 1
fi
IMAGE_TAR="${2:-}"
COMPOSE_FILE="docker-compose.commercial.yml"
PREV_TAG=$(grep '^IMAGE_TAG=' .env 2>/dev/null | cut -d= -f2 || echo "v2.0.0")
BACKUP_FILE="data/backups/pre-upgrade-$(date +%Y%m%d-%H%M%S).sql.gz"

mkdir -p data/backups
echo "[1/5] 升级前强制快照备份至 ${BACKUP_FILE}..."
docker compose -f "${COMPOSE_FILE}" exec -T pg sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip -9 > "${BACKUP_FILE}"

if [[ -n "${IMAGE_TAR}" && -f "${IMAGE_TAR}" ]]; then
  echo "[2/5] 导入新版本镜像包: ${IMAGE_TAR}..."
  docker load -i "${IMAGE_TAR}"
else
  echo "[2/5] 未提供离线镜像包，跳过 docker load。"
fi

echo "[3/5] 切换 IMAGE_TAG=${NEW_TAG} 并滚动重启..."
if grep -q '^IMAGE_TAG=' .env; then
  sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=${NEW_TAG}/" .env
else
  echo "IMAGE_TAG=${NEW_TAG}" >> .env
fi
docker compose -f "${COMPOSE_FILE}" up -d --no-deps backend frontend ops

echo "[4/5] 校验就绪探针..."
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/api/health/ready >/dev/null 2>&1; then
    echo "[5/5] 升级成功！当前运行版本: ${NEW_TAG}"
    exit 0
  fi
  sleep 2
done

echo "错误：新版本未通过健康检查，正在自动回滚至 ${PREV_TAG}..."
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=${PREV_TAG}/" .env
docker compose -f "${COMPOSE_FILE}" up -d --no-deps backend frontend ops
echo "已回滚镜像至 ${PREV_TAG}。如需恢复升级前数据库快照，请导入 ${BACKUP_FILE}。"
exit 1
