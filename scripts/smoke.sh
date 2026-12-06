#!/usr/bin/env bash
# Smoke check (`pnpm smoke`): the Playwright specs in apps/web/e2e against a fresh stack it starts
# and stops itself — no developer server is used.
#
#   1. recreates the database school_erp_e2e_${SMOKE_DB:-18} on the docker-compose Postgres (5442)
#      and migrates it (scripts/e2e-db.sh); with E2E_PG_URL set (CI) on that server instead
#   2. seeds it (generic fallback data unless prisma/seed-data.local/ exists), with an HR admin
#      password generated for this run only
#   3. builds and starts the API (port ${SMOKE_API_PORT:-4180}) and the web app (${SMOKE_WEB_PORT:-4181})
#   4. runs Playwright, then stops both servers by PID
#   5. builds and starts the public website (apps/website, standalone, port ${SMOKE_WEBSITE_PORT:-4182})
#      and runs its specs (apps/website/e2e) in the same Playwright project — so the website's smoke
#      is part of the `Smoke (desktop-en)` / `Smoke (phone-ar)` jobs and their GlitchTip-down legs
#
# Output is quiet: full logs go to apps/web/e2e/.logs/, the summary and any failures are printed.
# Extra arguments go to Playwright (e.g. `pnpm smoke 03-penalties`). The website's specs run only with
# no arguments or only `--project=…` ones (a named ERP spec skips them).
set -euo pipefail

# On a machine that has ~/.config/school-erp/e2e-ci-only (the owner's, so also every Claude agent on it),
# smoke runs on GitHub CI only (owner, 2026-11-21). Other developers run it locally as usual.
if [[ "${GITHUB_ACTIONS:-}" != "true" && -f "$HOME/.config/school-erp/e2e-ci-only" ]]; then
  echo "✗ On this machine pnpm smoke runs on GitHub CI only (owner rule). Push and let CI run it." >&2
  exit 1
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
n="${SMOKE_DB:-18}"
api_port="${SMOKE_API_PORT:-4180}"
web_port="${SMOKE_WEB_PORT:-4181}"
website_port="${SMOKE_WEBSITE_PORT:-4182}"
# The API's internal listener (the website's service API, docs/ARCHITECTURE.md → Public website).
api_internal_port="${SMOKE_API_INTERNAL_PORT:-4183}"
db="school_erp_e2e_${n}"
pg_server="${E2E_PG_URL:-postgresql://postgres:postgres@localhost:5442}"
db_url="${pg_server}/${db}?schema=public"
logs="$root/apps/web/e2e/.logs"
mkdir -p "$logs"

api_pid=""
web_pid=""
website_pid=""
uploads=""
stop_servers() {
  for pid in "$website_pid" "$web_pid" "$api_pid"; do
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      wait "$pid" 2>/dev/null || true
    fi
  done
  if [[ -n "$uploads" ]]; then rm -rf "$uploads"; fi
}
trap stop_servers EXIT INT TERM

step() { printf 'smoke: %s\n' "$*"; }
fail() {
  printf 'smoke: FAILED — %s (log: %s)\n' "$1" "$2" >&2
  tail -n 40 "$2" >&2 || true
  exit 1
}

# The website's specs take only the Playwright project from the arguments; any other argument names
# ERP specs, and the website's are skipped.
website_args=()
run_website=true
for arg in "$@"; do
  if [[ "$arg" == --project=* ]]; then website_args+=("$arg"); else run_website=false; fi
done

for port in "$api_port" "$web_port" "$website_port" "$api_internal_port"; do
  if lsof -ti "tcp:${port}" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "smoke: port ${port} is already in use — stop that server or set SMOKE_API_PORT / SMOKE_WEB_PORT / SMOKE_WEBSITE_PORT / SMOKE_API_INTERNAL_PORT" >&2
    exit 1
  fi
done

SEED_ADMIN_PASSWORD="$(openssl rand -hex 16)"
export SEED_ADMIN_PASSWORD
jwt_secret="$(openssl rand -hex 32)"
# The website's service key for this run (≥ 32 bytes, ≥ 16 different characters): the API accepts
# it on its internal listener, the website sends it (apps/website/src/lib/erp/erp.ts), and the web specs
# submit applications with it (apps/web/e2e/support/recruitment-applications.ts).
website_key="$(openssl rand -base64 48 | tr -d '\n/+=')"

step "database ${db}"
drop_sql="DROP DATABASE IF EXISTS ${db} WITH (FORCE)"
if [[ -n "${E2E_PG_URL:-}" ]]; then
  PGOPTIONS=--client-min-messages=warning psql "${E2E_PG_URL}/postgres" -qc "$drop_sql" >/dev/null \
    || fail "dropping ${db} (is Postgres at E2E_PG_URL up?)" /dev/null
else
  docker exec -e PGOPTIONS=--client-min-messages=warning school-erp-db psql -U postgres -qc "$drop_sql" >/dev/null \
    || fail "dropping ${db} (is the school-erp-db container running? docker compose up -d)" /dev/null
fi
"$root/scripts/e2e-db.sh" "$n" >"$logs/db.log" 2>&1 || fail "creating ${db}" "$logs/db.log"

step "building shared, api and web"
pnpm --filter @school-erp/shared build >"$logs/build.log" 2>&1 || fail "building shared" "$logs/build.log"
pnpm --filter api exec nest build >>"$logs/build.log" 2>&1 || fail "building the api" "$logs/build.log"
# NEXT_PUBLIC_E2E_HOOKS: test-only hooks (window.__e2eToast) baked into this build, never a real one.
(cd "$root/apps/web" && BASE_URL="http://localhost:${api_port}" NEXT_PUBLIC_E2E_HOOKS=true pnpm exec next build) >>"$logs/build.log" 2>&1 \
  || fail "building the web app" "$logs/build.log"
if $run_website; then
  # The standalone server, as in its Docker image (deploy/docker/Dockerfile.website), with its static files.
  site="$root/apps/website"
  # Built with the key set, as a real build may be: the check then looks for the key itself too.
  (cd "$site" && ERP_SERVICE_KEY="$website_key" pnpm exec next build && ERP_SERVICE_KEY="$website_key" node scripts/check-client-bundle.mjs \
    && rm -rf .next/standalone/apps/website/.next/static \
    && cp -R .next/static .next/standalone/apps/website/.next/static) >"$logs/website-build.log" 2>&1 \
    || fail "building the website" "$logs/website-build.log"
fi

uploads="$(mktemp -d)"
api_env=(
  NODE_ENV=development
  PORT="$api_port"
  DATABASE_URL="$db_url"
  CORS_ORIGIN="http://localhost:${web_port}"
  UPLOADS_DIR="$uploads"
  JWT_ACCESS_SECRET="$jwt_secret"
  COOKIE_SECURE=false
  # Every spec signs in through the API and the browser from 127.0.0.1, far quicker than a person:
  # limits nobody reaches here. The real values are tested in the API e2e (security.e2e-spec.ts).
  RATE_LIMIT_GLOBAL=1000000
  RATE_LIMIT_GLOBAL_IP=1000000
  RATE_LIMIT_AUTH=1000000
  RATE_LIMIT_AUTH_IP=1000000
  RATE_LIMIT_REFRESH=1000000
  RATE_LIMIT_HEAVY=1000000
  RATE_LIMIT_WEBSITE_READS_PER_IP_PER_MINUTE=1000000
  # The website's service API on its own listener, for the website's specs.
  INTERNAL_PORT="$api_internal_port"
  WEBSITE_SERVICE_KEY="$website_key"
)

step "seeding"
(cd "$root/apps/api" && env "${api_env[@]}" pnpm exec ts-node --transpile-only prisma/seed/index.ts) \
  >"$logs/seed.log" 2>&1 || fail "seeding" "$logs/seed.log"

wait_for() {
  local url="$1" pid="$2" log="$3"
  for _ in $(seq 1 120); do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then return 0; fi
    kill -0 "$pid" 2>/dev/null || fail "server exited before answering ${url}" "$log"
    sleep 1
  done
  fail "no answer from ${url} after 120 s" "$log"
}

step "starting the api on ${api_port} and the web app on ${web_port}"
(cd "$root/apps/api" && exec env "${api_env[@]}" node dist/main.js) >"$logs/api.log" 2>&1 &
api_pid=$!
wait_for "http://localhost:${api_port}/health" "$api_pid" "$logs/api.log"

(cd "$root/apps/web" && exec env BASE_URL="http://localhost:${api_port}" PORT="$web_port" \
  node node_modules/next/dist/bin/next start --port "$web_port") >"$logs/web.log" 2>&1 &
web_pid=$!
wait_for "http://localhost:${web_port}/en/login" "$web_pid" "$logs/web.log"

# Summary lines ("6 passed (1.2m)", "1 failed", …) and, on failure, the failures in full.
report() {
  local status="$1" log="$2"
  grep -E '^\s+[0-9]+ (passed|failed|flaky|skipped|did not run)' "$log" || true
  if [[ $status -ne 0 ]]; then
    # Every failing test's title first (the details below are cut at 200 lines).
    grep -E '^  [0-9]+\) ' "$log" || true
    sed -n '/^  [0-9]*) /,$p' "$log" | head -n 200
    echo "smoke: FAILED — full log: ${log#"$root"/}" >&2
  fi
}

step "running the specs"
set +e
(cd "$root/apps/web" && BASE_URL="http://localhost:${web_port}" API_URL="http://localhost:${api_port}" \
  INTERNAL_API_URL="http://127.0.0.1:${api_internal_port}" WEBSITE_SERVICE_KEY="$website_key" \
  pnpm exec playwright test "$@") >"$logs/playwright.log" 2>&1
status=$?
set -e
report "$status" "$logs/playwright.log"

website_status=0
if $run_website; then
  # Against the API's internal listener with this run's key (T16): the school's profile, the logo
  # and /health/erp come from the seeded ERP. 127.0.0.1, not localhost, so the server and the
  # browser agree on the address family. PUBLIC_BASE_URL: its own address, for the canonicals,
  # hreflang and the sitemap (T17). FORM_TOKEN_SECRET: the application form's token key, one per
  # run (T18; a production server without one sends no application).
  step "starting the website on ${website_port} and running its specs"
  (cd "$site/.next/standalone/apps/website" && exec env NODE_ENV=production HOSTNAME=127.0.0.1 PORT="$website_port" \
    ERP_INTERNAL_URL="http://127.0.0.1:${api_internal_port}" ERP_SERVICE_KEY="$website_key" \
    PUBLIC_BASE_URL="http://127.0.0.1:${website_port}" FORM_TOKEN_SECRET="$(openssl rand -base64 48 | tr -d '\n/+=')" \
    node server.js) >"$logs/website.log" 2>&1 &
  website_pid=$!
  # /health, not a careers page: a page now would put the job list in the website's 60 s cache
  # before the specs' global setup posts the smoke jobs through the API (API_URL, the admin's password).
  wait_for "http://127.0.0.1:${website_port}/health" "$website_pid" "$logs/website.log"
  set +e
  (cd "$site" && BASE_URL="http://127.0.0.1:${website_port}" API_URL="http://localhost:${api_port}" \
    pnpm exec playwright test ${website_args[@]+"${website_args[@]}"}) >"$logs/website-playwright.log" 2>&1
  website_status=$?
  set -e
  report "$website_status" "$logs/website-playwright.log"
fi

if [[ $status -ne 0 ]]; then exit "$status"; fi
if [[ $website_status -ne 0 ]]; then exit "$website_status"; fi
echo "smoke: passed — screenshots in apps/web/e2e/screenshots/ and apps/website/e2e/screenshots/"
