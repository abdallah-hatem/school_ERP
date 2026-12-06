#!/usr/bin/env bash
# A feature starts with its plan unless it's small (owner, 2026-12-02; docs/CONVENTIONS.md → Plans).
# Runs in `pnpm ci:local` (push hook + CI) as `pnpm plans:check`.
#
# 1. A PR from a `feature/` branch says in its body, on one line, either
#      Plan: docs/plans/<file>.md       — the plan, on the base branch or in the change, or
#      Plan: not needed — <reason>      — why the feature is small.
#    On CI the body is read from GITHUB_EVENT_PATH (pull_request.body) and the branch from
#    GITHUB_HEAD_REF. Locally there is no PR body, so the check only warns. Other branch prefixes
#    (fix/, chore/, docs/, refactor/, …) are exempt. Editing the body doesn't re-run CI; a push does.
# 2. A new module — a folder under apps/api/src/modules/ or apps/web/src/modules/ that the base
#    branch doesn't have — always needs a plan whose file name contains the module's name.
# 3. A plan dated 2026-12-02 or later must have every heading of docs/plans/TEMPLATE.md, each with
#    something under it ("not needed — <reason>" is fine). Older plans are grandfathered and only
#    need Spec, Tasks and Edge cases somewhere.
# The check doesn't judge the plan, or whether a feature really is small; review does.
#
# Overrides (used by scripts/tests/check-feature-plans.test.mjs):
#   PLANS_ROOT      the repo to check (default: this script's repo)
#   PLANS_BASE_REF  the base to compare with, used as-is without fetching (default: origin/<base>;
#                   on a CI push, HEAD's first parent)
#   PLANS_BRANCH    the branch name (default: GITHUB_HEAD_REF, else the current branch)
#   PLANS_PR_BODY   the PR body, when set (default: pull_request.body in GITHUB_EVENT_PATH)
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
elif [[ -n "${GITHUB_ACTIONS:-}" && -z "${GITHUB_BASE_REF:-}" ]]; then
  # A push on CI (dev's merge of a PR): the base is the branch before the merge, HEAD's first
  # parent, already in the 2-commit checkout. Never fetch here: a --depth=1 fetch of the pushed
  # branch is HEAD itself and would cut HEAD off from its parents, so `pr:check` (next in
  # ci:local) could no longer find its base.
  base="HEAD^1"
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

plan_exists() { # <path> — in this checkout or on the base
  [[ -f "$1" ]] || { $have_base && git cat-file -e "$base:$1" 2>/dev/null; }
}

plan_text() { # <path> — this checkout's copy, else the base's
  if [[ -f "$1" ]]; then cat "$1"; else git show "$base:$1" 2>/dev/null; fi
}

plan_date() { # <path> → YYYY-MM-DD from the file name, or nothing
  basename "$1" | grep -oE '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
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

# --- 1. the feature branch's "Plan:" line ---------------------------------------------------------
branch="${PLANS_BRANCH:-${GITHUB_HEAD_REF:-$(git rev-parse --abbrev-ref HEAD 2>/dev/null)}}"
have_body=false
body=""
if [[ -n "${PLANS_PR_BODY+set}" ]]; then
  have_body=true
  body="$PLANS_PR_BODY"
elif [[ -n "${GITHUB_EVENT_PATH:-}" && -f "$GITHUB_EVENT_PATH" ]] && command -v node >/dev/null; then
  # exit 3: not a pull_request event (a push to dev) — no body to check.
  if body=$(node -e '
      const e = require(process.argv[1]);
      if (!e.pull_request) process.exit(3);
      process.stdout.write(e.pull_request.body || "");' "$GITHUB_EVENT_PATH" 2>/dev/null); then
    have_body=true
  fi
fi

plan_line_hint='add "Plan: docs/plans/<file>.md" (start from '"$template"') or "Plan: not needed — <why it is small>"'
checked_feature=""
feature_note=""
if [[ "$branch" == feature/* ]]; then
  if ! $have_body; then
    printf '  ! %s: no PR body to read here — on CI the PR body must say "Plan: docs/plans/<file>.md" or "Plan: not needed — <reason>" (CONVENTIONS → Plans)\n' "$branch"
    feature_note="Plan: line not checked locally (no PR body)"
  else
    # The first "Plan:" line, without HTML comments; then its value without backticks or bold.
    line=$(printf '%s\n' "$body" | tr -d '\r' | sed -E 's/<!--.*-->//g' |
      grep -iE '^[[:space:]>*_-]*plan[*_]*[[:space:]]*:' | head -1)
    value=$(printf '%s' "$line" | sed -E 's/^[^:]*:[*_]*[[:space:]]*//; s/[`*]//g; s/[[:space:]]+$//')
    lower=$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]')
    path=$(printf '%s' "$value" | grep -oE 'docs/plans/[^] )>"]+\.md' | head -1)
    if [[ -z "$line" ]]; then
      fail "$branch: the PR body has no \"Plan:\" line" "$plan_line_hint"
    elif [[ "$lower" == "not needed"* ]]; then
      reason=$(printf '%s' "$value" | cut -c11- | sed -E 's/^[[:space:]]*//; s/^(—|–|-|:)+[[:space:]]*//')
      if [[ -z "$reason" || "$reason" == "<"*">" ]]; then
        fail "$branch: \"Plan: not needed\" without a reason" \
          "say why the feature is small: \"Plan: not needed — <reason>\" (CONVENTIONS → Plans)"
      else
        feature_note="plan not needed — $reason"
      fi
    elif [[ -z "$path" ]]; then
      fail "$branch: the PR body's \"Plan:\" line names no plan (\"${value:-empty}\")" "$plan_line_hint"
    elif [[ "$path" == "$template" ]]; then
      fail "$branch: \"Plan:\" points at the template — copy it to docs/plans/$(date +%F)-<feature>-plan.md"
    elif ! plan_exists "$path"; then
      fail "$branch: \"Plan: $path\" doesn't exist on the base or in this change" \
        "add it (start from $template), or fix the path in the PR body and push again"
    else
      check_plan "$path" "plan of $branch"
      checked_feature="$path"
    fi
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
  echo "A feature starts with its plan unless it's small (docs/CONVENTIONS.md → Plans). Plans start"
  echo "from $template; a heading that doesn't apply says \"not needed — <reason>\"."
  exit 1
fi
if [[ -n "$checked_feature" ]]; then
  echo "feature plans: ok — $branch → $checked_feature; new modules: $new_modules"
elif [[ -n "$feature_note" ]]; then
  echo "feature plans: ok — $branch: $feature_note; new modules: $new_modules"
else
  echo "feature plans: ok — $branch is not a feature/ branch (no Plan: line needed); new modules: $new_modules"
fi
