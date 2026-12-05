import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';

/*
 * D30: the lint rule `local/no-swallowed-errors` (eslint-rules/no-swallowed-errors.js, wired in
 * eslint.config.mjs for src/). A catch re-throws, reports, or says `// not reported: <reason>`.
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports -- the rule is plain CommonJS, outside src/
const rule = require('../../../eslint-rules/no-swallowed-errors.js') as Rule.RuleModule;

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: 'module' } });
const swallowed = [{ messageId: 'swallowed' }];

const IMPORT = "import { reportError, reportRequestError } from '../common/error-tracking';\n";

tester.run('no-swallowed-errors', rule, {
  valid: [
    'try { a(); } catch (e) { throw e; }',
    'try { a(); } catch (e) { if (e instanceof X) throw wrap(e); throw e; }',
    IMPORT + 'try { a(); } catch (e) { log(e); reportError(e, { tags: {} }); }',
    IMPORT + 'async function f() { try { a(); } catch (e) { await reportRequestError(e); return null; } }',
    IMPORT + 'try { a(); } catch (e) { if (x) { reportError(e, {}); return 1; } else throw e; }',
    // A helper of this file whose every path throws.
    'function rethrowUnique(e) { if (u(e)) throw new Conflict(); throw e; }\ntry { a(); } catch (e) { rethrowUnique(e); }',
    'try { a(); } catch {\n  // not reported: a missing file is null\n  return null;\n}',
    'try { a(); } catch (e) {\n  // not reported: only a duplicate is expected; anything else goes on\n  if (dup(e)) return null;\n  throw e;\n}',
    'p.catch((e) => { throw wrap(e); });',
    IMPORT + 'p.catch((e) => reportError(e, { tags: {} }));',
    'p.catch((e) => Promise.reject(wrap(e)));',
    IMPORT + 'p.then(ok, (e) => reportError(e, {}));',
    '// not reported: draining only\nawait body.catch(() => undefined);',
    'p\n  // not reported: best effort\n  .catch(() => undefined);',
    // Not a promise's handler: a method with other arguments, or a non-function.
    'list.catch(a, b);',
    'p.catch(handler);',
    'p.then(ok);',
  ],
  invalid: [
    { code: 'try { a(); } catch (e) { logger.error(e); }', errors: swallowed },
    { code: 'try { a(); } catch {}', errors: swallowed },
    { code: 'try { a(); } catch { /* ignore */ }', errors: swallowed },
    { code: 'p.catch(() => null);', errors: swallowed },
    { code: 'p.catch((e) => { logger.warn(e); return null; });', errors: swallowed },
    // A throw on one branch only: every other error is swallowed.
    { code: 'try { a(); } catch (e) { if (e instanceof X) return null; throw e; }', errors: swallowed },
    { code: 'try { a(); } catch (e) { if (bad(e)) throw e; }', errors: swallowed },
    // reportError that isn't the error-tracking one, or a name that only looks like it.
    { code: "import { reportError } from './somewhere';\ntry { a(); } catch (e) { reportError(e); }", errors: swallowed },
    { code: 'try { a(); } catch (e) { reportMyError(e); }', errors: swallowed },
    { code: 'try { a(); } catch (e) { rethrowLater(e); }', errors: swallowed },
    // A report after an early return doesn't cover the return.
    { code: IMPORT + 'try { a(); } catch (e) { if (x) return; reportError(e, {}); }', errors: swallowed },
    // .then's rejection handler.
    { code: 'p.then(ok, (e) => logger.error(e));', errors: swallowed },
    { code: 'p.then(ok, () => undefined);', errors: swallowed },
    // A throw inside a nested function doesn't leave the catch.
    { code: 'try { a(); } catch (e) { later(() => { throw e; }); }', errors: swallowed },
    // The marker needs a reason.
    { code: 'try { a(); } catch {\n  // not reported:\n}', errors: swallowed },
    // A marker two lines above doesn't count.
    { code: '// not reported: far away\n\np.catch(() => null);', errors: swallowed },
  ],
});
