#!/usr/bin/env bash
# 从 CI 经 SSH 标准输入运行。只切换应用镜像，不回滚数据库或删除持久化数据。
set -Eeuo pipefail
umask 077

deploy_path=${1:?missing deploy path}
target_tag=${2:?missing image tag}
[[ "$target_tag" =~ ^sha-[0-9a-f]{40}$ ]] || { echo 'invalid image tag' >&2; exit 1; }
[[ "$deploy_path" =~ ^/[A-Za-z0-9._/-]+$ && "$deploy_path" != *..* ]] || {
  echo 'invalid deploy path' >&2; exit 1;
}
cd "$deploy_path"
[[ -f docker-compose.prod.yml && -f .env ]] || { echo 'production compose or .env is missing' >&2; exit 1; }

compose=(docker compose -f docker-compose.prod.yml)
backend_ref=$(docker inspect --format '{{.Config.Image}}' freight-backend 2>/dev/null) || backend_ref=''
frontend_ref=$(docker inspect --format '{{.Config.Image}}' freight-frontend 2>/dev/null) || frontend_ref=''
previous_tag=''
if [[ -n "$backend_ref" || -n "$frontend_ref" ]]; then
  [[ -n "$backend_ref" && -n "$frontend_ref" ]] || {
    echo 'only one existing application container was found; refusing an unsafe upgrade' >&2; exit 1;
  }
  previous_backend_tag=${backend_ref##*:}
  previous_frontend_tag=${frontend_ref##*:}
  [[ "$previous_backend_tag" == "$previous_frontend_tag" ]] || {
    echo 'existing application containers have different tags; refusing an unsafe upgrade' >&2; exit 1;
  }
  previous_tag=$previous_backend_tag
fi

wait_healthy() {
  local backend_health frontend_health attempt
  for ((attempt = 1; attempt <= 60; attempt++)); do
    backend_health=$(docker inspect --format '{{.State.Health.Status}}' freight-backend 2>/dev/null) || backend_health='missing'
    frontend_health=$(docker inspect --format '{{.State.Health.Status}}' freight-frontend 2>/dev/null) || frontend_health='missing'
    if [[ "$backend_health" == healthy && "$frontend_health" == healthy ]]; then
      return 0
    fi
    sleep 5
  done
  echo "health check failed: backend=$backend_health frontend=$frontend_health" >&2
  return 1
}

rollback() {
  if [[ -z "$previous_tag" ]]; then
    echo 'no previous application version exists; manual recovery required' >&2
    return 1
  fi
  echo "restoring previous application tag: $previous_tag" >&2
  if ! IMAGE_TAG="$previous_tag" "${compose[@]}" up -d --remove-orphans; then
    echo 'application rollback failed; manual recovery required' >&2
    return 1
  fi
  if ! wait_healthy; then
    echo 'previous application version did not become healthy' >&2
    return 1
  fi
  echo "previous application version restored: $previous_tag" >&2
}

echo "deploying $target_tag (previous: ${previous_tag:-none})"
IMAGE_TAG="$target_tag" "${compose[@]}" pull
if ! IMAGE_TAG="$target_tag" "${compose[@]}" up -d --remove-orphans; then
  rollback || exit 1
  exit 1
fi
if ! wait_healthy; then
  rollback || exit 1
  exit 1
fi

mkdir -p .deploy
printf '%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$target_tag" "${previous_tag:-none}" >> .deploy/releases.log
echo "release healthy: $target_tag"
