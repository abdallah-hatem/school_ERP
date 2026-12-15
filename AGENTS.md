# School ERP instructions for Codex

## Before editing

1. Read `docs/agents/BRIEF.md`, `CLAUDE.md`, `docs/PROJECT.md`, `docs/CONVENTIONS.md` and the relevant sections of `docs/ARCHITECTURE.md`. Check for additional `AGENTS.md` files under the apps you touch. Project conventions override skill defaults.
2. Read Abdallah's `build-software/SKILL.md` to choose the workflow. For bugs, follow its systematic debugging path. Reproduce the problem, add a failing regression test, make the fix and verify it where this machine permits. Follow the feature planning rules for new features.
3. Read `building-backends/SKILL.md` for API work and `building-frontends/SKILL.md` for web work, including data fetching. Use both for changes across the stack. Check the relevant reference files and existing examples in the same module.
4. Look for these skills in the installed `abdallah-skills@abdallah-hatem` plugin or the local `abdallah-hatem/claude-skills` checkout under `plugins/abdallah-skills/skills/`. On the owner's Mac, check `~/Desktop/Projects/Personal/claude-skills/plugins/abdallah-skills/skills/`. If a skill is unavailable, say so and follow the project documentation.
5. Check Git status and preserve existing work. Use a dedicated worktree from the latest `origin/dev` and the project branch prefix for the task, such as `fix/` for bugs. Reuse the task's worktree when continuing it. Never push without explicit permission.

## Implementation and verification

- Keep controllers thin, business logic in services and database access in repositories. Follow the permission, audit and transaction rules in `docs/CONVENTIONS.md`, including the no-change audit path.
- Keep web endpoints in the relevant module's `apis.ts` and use the shared `apiFetch` and `handleResponse`. Follow the local Next.js guide for the installed version.
- Before running tests, check `git config --get ci.skipUnitTests` and `~/.config/school-erp/e2e-ci-only`. On the owner's machine, all test suites run in GitHub CI. Use `pnpm lint`, `pnpm typecheck` and `pnpm ci:local` locally. Preserve the skip settings. Elsewhere follow the project's testing instructions.
- Report which checks ran, which still need CI and where the changes live. Keep the owner's local app, ports and database untouched.
