#!/usr/bin/env bash
# Uploads the web build's browser source maps to our GlitchTip (docs/ERROR_TRACKING.md → Source
# maps), then deletes them, so browser stack traces show src/*.tsx files and lines and no map is
# ever served. Runs after `next build`; does nothing unless SENTRY_AUTH_TOKEN and SENTRY_URL are set
# (then SENTRY_ORG and SENTRY_PROJECT too). NEXT_PUBLIC_SENTRY_RELEASE, when set, is the release.
# Turbopack writes each chunk's debug ID into it and its map (next.config.ts), so nothing is injected.
set -Eeuo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${SENTRY_AUTH_TOKEN:-}" || -z "${SENTRY_URL:-}" ]]; then
  echo "source maps: not uploaded (SENTRY_AUTH_TOKEN / SENTRY_URL not set)"
  exit 0
fi
: "${SENTRY_ORG:?SENTRY_ORG is needed to upload source maps}"
: "${SENTRY_PROJECT:?SENTRY_PROJECT is needed to upload source maps}"

release="${NEXT_PUBLIC_SENTRY_RELEASE:-}"
node_modules/.bin/sentry-cli sourcemaps upload ${release:+--release "$release"} .next/static
# Never serve them: delete the maps and the comments pointing at them.
find .next/static -name '*.map' -delete
find .next/static -name '*.js' -exec sed -i.bak -e 's|^//# sourceMappingURL=.*$||' {} +
find .next/static -name '*.js.bak' -delete
echo "source maps: uploaded to ${SENTRY_URL} (${SENTRY_ORG}/${SENTRY_PROJECT}${release:+, release $release}) and deleted"
