#!/usr/bin/env bash
# No feature starts without its plan (owner, 2026-12-02; docs/CONVENTIONS.md → Plans).
# Runs in `pnpm ci:local` (push hook + CI) as `pnpm plans:check`.
#
# 1. A branch named `feature/<name>` needs a plan in docs/plans/ whose file name contains <name>
#    (docs/plans/2026-12-03-fee-discounts-plan.md for feature/fee-discounts). A task branch of a
#    bigger plan may add a suffix: feature/fee-discounts-t2 also matches that plan. The plan may be
#    on the base branch already or added in the same change. Other prefixes (fix/, chore/, docs/,
#    refactor/, …) are exempt. The branch is GITHUB_HEAD_REF on CI, the current branch locally.
# 2. A new module — a folder under apps/api/src/modules/ or apps/web/src/modules/ that the base
#    branch doesn't have — needs a plan whose file name contains the module's name.
# 3. A plan dated 2026-12-02 or later must have every heading of docs/plans/TEMPLATE.md, each with
#    something under it ("not needed — <reason>" is fine). Older plans are grandfathered and only
#    need Spec, Tasks and Edge cases somewhere.
# The check doesn't judge the plan; review does.
#
# Overrides (used by scripts/tests/check-feature-plans.test.mjs):
#   PLANS_ROOT      the repo to check (default: this script's repo)
#   PLANS_BASE_REF  the base to compare with, used as-is without fetching (default: origin/<base>)
#   PLANS_BRANCH    the branch name (default: GITHUB_HEAD_REF, else the current branch)
set -uo pipefail
cd "${PLANS_ROOT:-$(dirname "$0")/..}" || exit 2

template=docs/plans/TEMPLATE.md
headings_from=2026-12-02
# Required headings: what a heading must start with (any case, ## or ###) | how to name it.
required=(
  "spec|Spec"
  "scope|Scope / out of scope"
  "design|Design"
  "tasks|Tasks"
  "edge cases|Edge cases"
  "time walk|Time walk"
  "blind scenarios|Blind scenarios"
  "permissions|Permissions and scope"
  "audit|Audit"
  "notifications|Notifications"
  "i18n|i18n / RTL"
  "errors|Errors and monitoring"
  "screens|Screens and loading states"
  "tests|Tests"
  "review|Review"
  "log entry|Log entry"
)

# --- the base -------------------------------------------------------------------------------------
if [[ -n "${PLANS_BASE_REF:-}" ]]; then
  base="$PLANS_BASE_REF"
else
  base_branch="${GITHUB_BASE_REF:-dev}"
  # On CI the checkout is shallow anyway; on a developer's clone a --depth fetch would make the
  # whole clone shallow, so locally fetch normally.
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    git fetch -q --depth=1 origin "$base_branch" 2>/dev/null || true
  else
    git fetch -q origin "$base_branch" 2>/dev/null || true
  fi
  base="origin/$base_branch"
fi
have_base=true
if ! git rev-parse -q --verify "$base^{commit}" >/dev/null; then
  have_base=false
  echo "  · can't find $base — new-module check skipped, plans read from this checkout only"
fi

# --- helpers --------------------------------------------------------------------------------------
# Every plan file (docs/plans/*.md except the template), on the base or in this checkout.
all_plans() {
  {
    $have_base && git ls-tree --name-only "$base:docs/plans/" 2>/dev/null | sed 's|^|docs/plans/|'
    ls docs/plans/*.md 2>/dev/null
  } | grep -E '\.md$' | grep -v "^$template\$" | sort -u
}

plan_text() { # <path> — this checkout's copy, else the base's
  if [[ -f "$1" ]]; then cat "$1"; else git show "$base:$1" 2>/dev/null; fi
}

plan_date() { # <path> → YYYY-MM-DD from the file name, or nothing
  basename "$1" | grep -oE '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
}

plan_slug() { # docs/plans/2026-12-03-fee-discounts-plan.md → fee-discounts
  basename "$1" .md | sed -E 's/^[0-9]{4}-[0-9]{2}-[0-9]{2}-//; s/-plan$//'
}

# Plans that belong to <name>: the file name contains it, or <name> is <plan's slug>-<suffix>.
plans_for() { # <name>
  local plan
  for plan in $(all_plans); do
    if [[ "$(basename "$plan")" == *"$1"* || "$1" == "$(plan_slug "$plan")"-* ]]; then
      echo "$plan"
    fi
  done
}

failed=0
fail() { # <message> [<hint>…]
  printf '  ✗ %s\n' "$1"
  shift
  [[ $# -gt 0 ]] && printf '    %s\n' "$@"
  failed=1
}

# Checks one plan's contents; prints its failures.
check_plan() { # <path> <what it is for>
  local plan="$1" what="$2" text date entry key name
  text=$(plan_text "$plan")
  date=$(plan_date "$plan")
  if [[ -n "$date" && ! "$date" < "$headings_from" ]]; then
    for entry in "${required[@]}"; do
      key="${entry%%|*}"
      name="${entry#*|}"
      # 0: heading with something under it · 1: missing · 2: present but empty
      printf '%s\n' "$text" | awk -v key="$key" '
        BEGIN { state = 1 }
        /^[ \t]*(```|~~~)/ { fence = !fence; if (inside) { state = 0; exit } next }
        /^#/ && !fence {
          if (inside) exit
          line = tolower($0)
          if (match(line, /^##+[ \t]+/) && index(substr(line, RLENGTH + 1), key) == 1) {
            inside = 1; state = 2
          }
          next
        }
        inside && /[^ \t]/ { state = 0; exit }
        END { exit state }'
      case $? in
        1) fail "$plan ($what): no \"## $name\" heading" ;;
        2) fail "$plan ($what): \"## $name\" is empty — fill it in, or write \"not needed — <reason>\"" ;;
      esac
    done
  else
    # Grandfathered (before $headings_from): the old rule — Spec, Tasks and Edge cases somewhere.
    for key in "spec" "task" "edge case"; do
      if ! printf '%s\n' "$text" | grep -qi "$key"; then
        fail "$plan ($what): has no $key section"
      fi
    done
  fi
}

# --- 1. the feature branch ------------------------------------------------------------------------
branch="${PLANS_BRANCH:-${GITHUB_HEAD_REF:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null)}}"
checked_feature=""
if [[ "$branch" == feature/* ]]; then
  name="${branch#feature/}"
  matches=$(plans_for "$name")
  if [[ -z "$matches" ]]; then
    fail "$branch: no plan in docs/plans/ whose file name contains \"$name\"" \
      "copy $template to docs/plans/$(date +%F)-$name-plan.md, fill it in, and commit it before the code"
  else
    # The newest matching plan is the feature's plan.
    plan=$(printf '%s\n' "$matches" | sort | tail -1)
    check_plan "$plan" "plan of $branch"
    checked_feature="$plan"
  fi
fi

# --- 2. new modules -------------------------------------------------------------------------------
modules_in() { # <ref|WORKTREE> <dir>
  if [[ "$1" == WORKTREE ]]; then
    [[ -d "$2" ]] && find "$2" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | sort -u
  else
    git ls-tree -d --name-only "$1:$2" 2>/dev/null | sort -u
  fi
}

new_modules=0
if $have_base; then
  for dir in apps/api/src/modules apps/web/src/modules; do
    new=$(comm -13 <(modules_in "$base" "$dir") <(modules_in WORKTREE "$dir"))
    for module in $new; do
      new_modules=$((new_modules + 1))
      plan=$(all_plans | grep -F -- "$module" | sort | tail -1)
      if [[ -z "$plan" ]]; then
        fail "new module \"$module\" ($dir) has no plan — copy $template to docs/plans/$(date +%F)-$module-plan.md"
      elif [[ "$plan" != "$checked_feature" ]]; then
        check_plan "$plan" "plan of new module $module"
      fi
    done
  done
fi

# --- result ---------------------------------------------------------------------------------------
if [[ $failed -ne 0 ]]; then
  echo
  echo "No feature starts without its plan. Start from $template; the rules are in"
  echo "docs/CONVENTIONS.md → Plans. A heading that doesn't apply says \"not needed — <reason>\"."
  exit 1
fi
if [[ -n "$checked_feature" ]]; then
  echo "feature plans: ok — $branch → $checked_feature"
elif [[ "$branch" == feature/* ]]; then
  echo "feature plans: ok"
else
  echo "feature plans: ok — $branch is not a feature/ branch (no plan needed); new modules: $new_modules"
fi
