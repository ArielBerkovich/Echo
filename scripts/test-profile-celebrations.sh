#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
repo_root=$PWD
scratch=$(mktemp -d)
project="echo-profile-$(basename "$scratch" | tr '[:upper:].' '[:lower:]-')"
export JWT_SECRET=profile-e2e-local-test-secret
compose=(docker compose -p "$project" -f "$repo_root/docker-compose.yml" -f "$scratch/compose.yml")

cat > "$scratch/compose.yml" <<'YAML'
services:
  client:
    container_name: !reset null
    image: ${PROFILE_E2E_PROJECT}-client
    ports: !override
      - "127.0.0.1::8080"
  server:
    image: ${PROFILE_E2E_PROJECT}-server
    environment:
      MONGO_URI: mongodb://mongo:27017/echo?replicaSet=rs0
      RHSSO_ENABLED: "false"
      AUTH_RATE_LIMIT_MAX: "200"
    depends_on: !override
      mongo:
        condition: service_healthy
      mongo-init:
        condition: service_completed_successfully
      minio:
        condition: service_healthy
YAML
export PROFILE_E2E_PROJECT="$project"

cleanup() {
  local result=$?
  trap - EXIT
  if ! "${compose[@]}" down --volumes --remove-orphans --rmi local; then
    result=1
  fi
  rm -rf -- "$scratch"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

"${compose[@]}" up -d --build --wait client
address=$("${compose[@]}" port client 8080)
export ECHO_E2E_BASE_URL="http://$address"
export ECHO_E2E_API_BASE_URL="$ECHO_E2E_BASE_URL"
export ECHO_E2E_EXTERNAL_SERVER=1

for (( attempt=1; attempt<=30; attempt++ )); do
  if curl -fsS "$ECHO_E2E_BASE_URL/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
curl -fsS "$ECHO_E2E_BASE_URL/api/health" >/dev/null

cd client
if (( $# )); then
  npx playwright test "$@"
else
  npx playwright test e2e/birthday.spec.ts e2e/organization-anniversary.spec.ts e2e/profile-completion.spec.ts
  npx playwright test e2e/auth.spec.ts -g 'registration rejects accounts without both required dates|create account tab submits registration payload'
  npx playwright test e2e/workspace.spec.ts -g 'marks users whose birthday is today'
fi
