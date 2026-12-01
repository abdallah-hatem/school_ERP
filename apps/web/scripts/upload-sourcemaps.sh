#!/usr/bin/env bash
# Uploads the web build's browser source maps to our GlitchTip (docs/ERROR_TRACKING.md → Source
# maps), so browser stack traces show src/*.tsx files and lines. Runs after `next build`.
#
# Never fails the build: a missing setting or a failed upload is a warning. Whatever happens, every
# map under .next/static is deleted on the way out (trap on EXIT), with the comments pointing at
# them, so no map is ever served. next.config.ts makes maps only when SENTRY_AUTH_TOKEN and
# SENTRY_URL are set; Turbopack writes each chunk's debug ID into it and its map, so nothing is
# injected here. NEXT_PUBLIC_SENTRY_RELEASE, when set, is the release.
set -uo pipefail
cd "$(dirname "$0")/.."

delete_maps() {
  [[ -d .next/static ]] || return 0
  # No maps made (a build without a token): touch nothing, so the build is byte-identical.
  [[ -n "$(find .next/static -name '*.map' -print -quit)" ]] || return 0
  find .next/static -name '*.map' -delete
  find .next/static -name '*.js' -exec sed -i.bak -e 's|^//# sourceMappingURL=.*$||' {} +
  find .next/static -name '*.js.bak' -delete
}
trap delete_maps EXIT

if [[ -z "${SENTRY_AUTH_TOKEN:-}" || -z "${SENTRY_URL:-}" ]]; then
  echo "source maps: not uploaded (SENTRY_AUTH_TOKEN / SENTRY_URL not set)"
  exit 0
fi
if [[ -z "${SENTRY_ORG:-}" || -z "${SENTRY_PROJECT:-}" ]]; then
  echo "warning: source maps not uploaded — SENTRY_ORG and SENTRY_PROJECT are needed too"
  exit 0
fi

release="${NEXT_PUBLIC_SENTRY_RELEASE:-}"
if node_modules/.bin/sentry-cli sourcemaps upload ${release:+--release "$release"} .next/static; then
  echo "source maps: uploaded to ${SENTRY_URL} (${SENTRY_ORG}/${SENTRY_PROJECT}${release:+, release $release})"
else
  echo "warning: source maps upload failed — the build goes on; stack traces of this build stay minified"
fi
exit 0
