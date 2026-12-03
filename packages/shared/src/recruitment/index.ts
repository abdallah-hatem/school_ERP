/*
 * Recruitment (§12, spec docs/specs/2026-12-03-recruitment.md): statuses, stages, limits, the
 * contact matching forms, the generic privacy notice and the endpoints' zod schemas. The website's
 * internal API contract (`website-api.ts`, plan T9) joins them here.
 */
export * from './constants';
export * from './contact';
export * from './hire';
export * from './privacy-notice';
export * from './schemas';
export * from './types';
export * from './website-api';
