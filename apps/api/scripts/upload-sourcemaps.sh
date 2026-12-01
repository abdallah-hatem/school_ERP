#!/usr/bin/env bash
# Uploads the API build's source maps to our GlitchTip (docs/ERROR_TRACKING.md → Source maps), so
# stack traces show src/*.ts files and lines instead of dist/*.js. Runs after `nest build`; does
# nothing unless SENTRY_AUTH_TOKEN and SENTRY_URL are set (then SENTRY_ORG and SENTRY_PROJECT too).
# SENTRY_RELEASE, when set, is the release the maps belong to — the same value the API reports.
#
# Never fails the build: a missing setting or a failed upload is a warning. (The API's maps hold
# positions only, no source text, and ship in the image as before.)
set -uo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${SENTRY_AUTH_TOKEN:-}" || -z "${SENTRY_URL:-}" ]]; then
  echo "source maps: not uploaded (SENTRY_AUTH_TOKEN / SENTRY_URL not set)"
  exit 0
fi
if [[ -z "${SENTRY_ORG:-}" || -z "${SENTRY_PROJECT:-}" ]]; then
  echo "warning: source maps not uploaded — SENTRY_ORG and SENTRY_PROJECT are needed too"
  exit 0
fi

cli=node_modules/.bin/sentry-cli
# Debug IDs tie each dist file to its map, whatever path the file runs from (/app/dist in the image).
if "$cli" sourcemaps inject dist && "$cli" sourcemaps upload ${SENTRY_RELEASE:+--release "$SENTRY_RELEASE"} dist; then
  echo "source maps: uploaded to ${SENTRY_URL} (${SENTRY_ORG}/${SENTRY_PROJECT}${SENTRY_RELEASE:+, release $SENTRY_RELEASE})"
else
  echo "warning: source maps upload failed — the build goes on; stack traces of this build show dist/*.js"
fi
exit 0
