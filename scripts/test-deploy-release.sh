#!/usr/bin/env bash
set -Eeuo pipefail

repo_root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
fixture=$(mktemp -d "${TMPDIR:-/tmp}/freight-deploy-test.XXXXXX")
case "$fixture" in
  */freight-deploy-test.*) trap 'rm -rf -- "$fixture"' EXIT ;;
  *) echo 'unexpected test directory' >&2; exit 1 ;;
esac
mkdir -p "$fixture/bin" "$fixture/deploy"
touch "$fixture/deploy/docker-compose.prod.yml" "$fixture/deploy/.env"

cat > "$fixture/bin/docker" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == inspect ]]; then
  current=$(< "$MOCK_STATE_DIR/current_tag")
  if [[ "$3" == '{{.Config.Image}}' ]]; then
    echo "ghcr.io/example/$4:$current"
  elif [[ "${MOCK_FAIL_HEALTH:-}" == 1 && "$current" == "$MOCK_TARGET_TAG" ]]; then
    echo unhealthy
  else
    echo healthy
  fi
elif [[ "$1" == compose ]]; then
  case "$4" in
    pull)
      echo "pull:$IMAGE_TAG" >> "$MOCK_STATE_DIR/actions"
      [[ "${MOCK_PULL_FAIL:-}" != 1 ]]
      ;;
    up)
      echo "up:$IMAGE_TAG" >> "$MOCK_STATE_DIR/actions"
      printf '%s' "$IMAGE_TAG" > "$MOCK_STATE_DIR/current_tag"
      ;;
    *) exit 2 ;;
  esac
else
  exit 2
fi
EOF
cat > "$fixture/bin/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$fixture/bin/docker" "$fixture/bin/sleep"

old_tag="sha-$(printf 'a%.0s' {1..40})"
new_tag="sha-$(printf 'b%.0s' {1..40})"
export MOCK_STATE_DIR="$fixture" MOCK_TARGET_TAG="$new_tag"
export PATH="$fixture/bin:$PATH"

reset_fixture() {
  printf '%s' "$old_tag" > "$fixture/current_tag"
  : > "$fixture/actions"
}

reset_fixture
bash "$repo_root/scripts/deploy-release.sh" "$fixture/deploy" "$new_tag"
[[ "$(< "$fixture/current_tag")" == "$new_tag" ]]
grep -q "up:$new_tag" "$fixture/actions"
grep -q "$new_tag" "$fixture/deploy/.deploy/releases.log"

reset_fixture
if MOCK_PULL_FAIL=1 bash "$repo_root/scripts/deploy-release.sh" "$fixture/deploy" "$new_tag"; then
  echo 'pull failure was reported as success' >&2
  exit 1
fi
[[ "$(< "$fixture/current_tag")" == "$old_tag" ]]
! grep -q '^up:' "$fixture/actions"

reset_fixture
if MOCK_FAIL_HEALTH=1 bash "$repo_root/scripts/deploy-release.sh" "$fixture/deploy" "$new_tag"; then
  echo 'unhealthy release was reported as success' >&2
  exit 1
fi
[[ "$(< "$fixture/current_tag")" == "$old_tag" ]]
grep -q "up:$new_tag" "$fixture/actions"
grep -q "up:$old_tag" "$fixture/actions"

echo 'deployment success, pull failure and health-failure rollback tests passed'
