#!/usr/bin/env bash
# Uploads the API build's source maps to our GlitchTip (docs/ERROR_TRACKING.md → Source maps), so
# stack traces show src/*.ts files and lines instead of dist/*.js. Runs after `nest build`; does
# nothing unless SENTRY_AUTH_TOKEN and SENTRY_URL are set (then SENTRY_ORG and SENTRY_PROJECT too).
# SENTRY_RELEASE, when set, is the release the maps belong to — the same value the API reports.
set -Eeuo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${SENTRY_AUTH_TOKEN:-}" || -z "${SENTRY_URL:-}" ]]; then
  echo "source maps: not uploaded (SENTRY_AUTH_TOKEN / SENTRY_URL not set)"
  exit 0
fi
: "${SENTRY_ORG:?SENTRY_ORG is needed to upload source maps}"
: "${SENTRY_PROJECT:?SENTRY_PROJECT is needed to upload source maps}"

cli=node_modules/.bin/sentry-cli
# Debug IDs tie each dist file to its map, whatever path the file runs from (/app/dist in the image).
"$cli" sourcemaps inject dist
"$cli" sourcemaps upload ${SENTRY_RELEASE:+--release "$SENTRY_RELEASE"} dist
echo "source maps: uploaded to ${SENTRY_URL} (${SENTRY_ORG}/${SENTRY_PROJECT}${SENTRY_RELEASE:+, release $SENTRY_RELEASE})"
