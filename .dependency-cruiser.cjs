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

/*
 * The module order (CLAUDE.md, docs/ARCHITECTURE.md): core ← hr ← academics ← students ← the rest ←
 * accounting. A module depends only on modules below it. The named levels are listed bottom-up; any
 * other module is "the rest" (recruitment, fees, exams, …), above students and below accounting —
 * the rest may use each other (no-circular forbids a cycle). One rule per named level, generated, so
 * a module added later is ordered without editing this file.
 */
const ORDER_BELOW_THE_REST = ['hr', 'academics', 'students'];
const ORDER_TOP = 'accounting';

/**
 * For each named level: it may import only the named levels below it (and itself). `coreLevel`: an
 * app's modules that belong to core in the order (the web app's Administration, Activity and
 * Settings screens — the API keeps those in src/core/).
 */
function moduleOrderRules(app, root, coreLevel = []) {
  const core = coreLevel.length
    ? [
        {
          name: `${app}-module-order-core`,
          severity: 'error',
          comment:
            `Module order: the core-level modules (${coreLevel.join(', ')}) depend on no module above core ` +
            '(hr, recruitment, …). Emit an event or move the shared piece down (CLAUDE.md → Module order).',
          from: { path: `${root}modules/(${coreLevel.join('|')})/` },
          to: { path: `${root}modules/`, pathNot: `${root}modules/(${coreLevel.join('|')})/` },
        },
      ]
    : [];
  return [...core, ...ORDER_BELOW_THE_REST.map((name, i) => {
    const allowed = [...coreLevel, ...ORDER_BELOW_THE_REST.slice(0, i + 1)].join('|');
    const below = ORDER_BELOW_THE_REST.slice(0, i);
    return {
      name: `${app}-module-order-${name}`,
      severity: 'error',
      comment:
        `Module order: ${name} may depend only on ${below.length ? below.join(', ') : 'core'} — never on a module ` +
        'above it. Emit an event and let the module above react (CLAUDE.md → Module order).',
      from: { path: `${root}modules/${name}/` },
      to: { path: `${root}modules/`, pathNot: `${root}modules/(${allowed})/` },
    };
  })];
}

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
      from: { path: `${API}`, pathNot: `${API}(modules/${ORDER_TOP}/|app\\.module\\.ts$)` },
      to: { path: `${API}modules/${ORDER_TOP}/` },
    },
    // hr, academics and students below the rest (recruitment calls HR's EmployeesService; hr never
    // depends on recruitment). Core never imports a module (api-core-not-to-modules).
    ...moduleOrderRules('api', API),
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
    /*
     * A module's domain/ folder is pure business rules (CLAUDE.md → Full domain modelling; RULES.md
     * D35 / M4): no NestJS, no Prisma, no database, no services or repositories, no I/O. An allow-list,
     * so it covers whatever a future import might be: a domain file imports only files in its own
     * domain/ folder and @school-erp/shared (itself framework-free — shared-no-framework). Anything else
     * — @nestjs/*, @prisma/client, src/database, a repository, a service, a controller, a module, a Node
     * built-in (fs, http, child_process, …), another module, common/, core/ — fails. No pure helper is
     * allowed in yet; add one here with its reason if a domain ever needs it.
     * Any domain/ folder of a module or of a module's sub-area (modules/fees/domain,
     * modules/hr/payroll/domain), so a module that adds one is covered without editing this file. (One
     * optional level, written as an alternation: dependency-cruiser refuses a repeated group as unsafe.)
     * Specs are left out: a test may load fixtures (hr's payroll-line.spec.ts reads the seed's fallback
     * catalogue, plain data).
     * Tested by scripts/tests/domain-purity.test.mjs.
     */
    {
      name: 'api-domain-is-pure',
      severity: 'error',
      comment:
        'domain/ is pure business rules: it imports only its own domain/ folder and @school-erp/shared — ' +
        'no NestJS, Prisma, database, services, repositories or I/O. Pass the data in from the service ' +
        '(CLAUDE.md → Full domain modelling; docs/CONVENTIONS.md → Review, Layers).',
      from: { path: `${API}(modules/[^/]+/(|[^/]+/)domain/)`, pathNot: '\\.spec\\.ts$' },
      to: {
        pathNot: [`${API}$1`, '^@school-erp/shared(/|$)', '(^|/)(packages/shared|node_modules/@school-erp/shared)/'],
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
    // The module order holds on screens too (HR's screens never depend on recruitment's, above hr).
    ...moduleOrderRules('web', WEB, ['access', 'activity', 'settings']),
    {
      name: 'web-nothing-into-accounting',
      severity: 'error',
      comment: 'Accounting is the top of the module order on screens too: no other module’s screens depend on it.',
      from: { path: `${WEB}modules/`, pathNot: `${WEB}modules/${ORDER_TOP}/` },
      to: { path: `${WEB}modules/${ORDER_TOP}/` },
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
