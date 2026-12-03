/**
 * Module rules (docs/ARCHITECTURE.md → Enforcing the module rules), checked on every PR.
 * A second line of defence behind the ESLint boundary rules, in case one is disabled locally.
 *
 * Module order: common ← core ← hr ← academics ← students ← the rest (recruitment among them) ←
 * accounting. Changing it is a reviewed PR.
 * What never changes: no cycles, front doors (index.ts) only, only the owner writes.
 *
 * Run per app so each uses its own tsconfig path aliases: `pnpm deps:check`.
 */
const API = '^apps/api/src/';
const WEB = '^apps/web/src/';
const SITE = '^apps/website/src/';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'No circular dependencies, between modules or inside one.',
      from: {},
      to: { circular: true },
    },

    // ── api ──────────────────────────────────────────────────────────────
    {
      name: 'api-core-not-to-modules',
      severity: 'error',
      comment: 'core never imports modules — emit an event and let the module react.',
      from: { path: `${API}core/` },
      to: { path: `${API}modules/` },
    },
    {
      name: 'api-common-is-technical',
      severity: 'error',
      comment: 'common has no business meaning: it imports neither core nor modules.',
      from: { path: `${API}common/` },
      to: { path: `${API}(core|modules)/` },
    },
    {
      name: 'api-nothing-into-accounting',
      severity: 'error',
      comment: 'Accounting is the top of the module order: it reacts to the others; none depends on it.',
      from: { path: `${API}`, pathNot: `${API}(modules/accounting/|app\\.module\\.ts$)` },
      to: { path: `${API}modules/accounting/` },
    },
    {
      name: 'api-nothing-below-into-recruitment',
      severity: 'error',
      comment:
        'Recruitment sits above hr (it calls HR’s EmployeesService for a hired applicant): core and hr never ' +
        'depend on it. Accounting, above it, may.',
      from: { path: `${API}(core|modules/hr)/` },
      to: { path: `${API}modules/recruitment/` },
    },
    {
      name: 'api-module-front-door-only',
      severity: 'error',
      comment: "A module imports another module only through its index.ts — never its services, repositories or domain.",
      from: { path: `${API}modules/([^/]+)/` },
      to: {
        path: `${API}modules/[^/]+/`,
        pathNot: [`${API}modules/$1/`, `${API}modules/[^/]+/index\\.ts$`],
      },
    },
    {
      name: 'api-core-front-door-only',
      severity: 'error',
      comment: 'Inside core, one area imports another only through its index.ts.',
      from: { path: `${API}core/([^/]+)/` },
      to: {
        path: `${API}core/[^/]+/`,
        pathNot: [`${API}core/$1/`, `${API}core/[^/]+/index\\.ts$`],
      },
    },
    {
      name: 'api-core-notifications-above-its-areas',
      severity: 'error',
      comment:
        'core/notifications reads users and permissions and sits above them (spec → Where it lives): ' +
        'audit, permissions, roles, users, settings, jobs, events and school structure never import it.',
      from: { path: `${API}core/(audit|permissions|roles|users|settings|jobs|events|school-structure|sign-in-limit)/` },
      to: { path: `${API}core/notifications/` },
    },
    {
      name: 'api-outside-into-core-front-door-only',
      severity: 'error',
      comment: 'Modules reach core only through each core area’s index.ts.',
      from: { path: `${API}modules/` },
      to: { path: `${API}core/[^/]+/`, pathNot: `${API}core/[^/]+/index\\.ts$` },
    },

    // ── web ──────────────────────────────────────────────────────────────
    {
      name: 'web-core-shared-not-to-modules',
      severity: 'error',
      comment: 'src/core and src/shared never import src/modules.',
      from: { path: `${WEB}(core|shared|lib|store)/` },
      to: { path: `${WEB}modules/` },
    },
    {
      name: 'web-hr-not-into-recruitment',
      severity: 'error',
      comment: 'The module order holds on screens too: HR’s screens never depend on recruitment’s (above hr).',
      from: { path: `${WEB}modules/hr/` },
      to: { path: `${WEB}modules/recruitment/` },
    },
    {
      name: 'web-module-front-door-only',
      severity: 'error',
      comment: 'A frontend module imports another only through its index.ts.',
      from: { path: `${WEB}modules/([^/]+)/` },
      to: {
        path: `${WEB}modules/[^/]+/`,
        pathNot: [`${WEB}modules/$1/`, `${WEB}modules/[^/]+/index\\.tsx?$`],
      },
    },

    // ── website (the school's public website; docs/ARCHITECTURE.md → Public website) ──
    {
      name: 'website-shared-lib-not-to-modules',
      severity: 'error',
      comment: 'In apps/website, src/shared and src/lib never import src/modules.',
      from: { path: `${SITE}(shared|lib)/` },
      to: { path: `${SITE}modules/` },
    },
    {
      name: 'website-module-front-door-only',
      severity: 'error',
      comment: 'A website module imports another only through its index.ts.',
      from: { path: `${SITE}modules/([^/]+)/` },
      to: {
        path: `${SITE}modules/[^/]+/`,
        pathNot: [`${SITE}modules/$1/`, `${SITE}modules/[^/]+/index\\.tsx?$`],
      },
    },
    {
      name: 'website-not-into-the-erp-apps',
      severity: 'error',
      comment: 'The website may import packages/shared, never apps/web or apps/api: it reaches the ERP over HTTP only.',
      from: { path: '^apps/website/' },
      to: { path: '^apps/(web|api)/' },
    },
    {
      name: 'erp-apps-not-into-website',
      severity: 'error',
      comment: 'apps/web and apps/api never import the website.',
      from: { path: '^apps/(web|api)/' },
      to: { path: '^apps/website/' },
    },

    // ── packages/shared ─────────────────────────────────────────────────
    {
      name: 'shared-no-framework',
      severity: 'error',
      comment: 'packages/shared is plain TypeScript: no NestJS, React, Next.js or Prisma.',
      from: { path: '^packages/shared/' },
      to: { path: 'node_modules/(@nestjs|react|react-dom|next|@prisma|prisma)(/|$)' },
    },
    {
      name: 'shared-no-unresolved-packages',
      severity: 'error',
      comment: 'packages/shared must not import packages it does not declare (e.g. a framework).',
      from: { path: '^packages/shared/src/' },
      to: { couldNotResolve: true },
    },
    {
      name: 'shared-not-into-apps',
      severity: 'error',
      comment: 'packages/shared never imports from the apps.',
      from: { path: '^packages/shared/' },
      to: { path: '^apps/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|\\.next|coverage)/' },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
    reporterOptions: {
      dot: { collapsePattern: 'node_modules/(@[^/]+/[^/]+|[^/]+)' },
    },
  },
};
