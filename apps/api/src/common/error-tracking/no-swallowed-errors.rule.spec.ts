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

tester.run('no-swallowed-errors', rule, {
  valid: [
    'try { a(); } catch (e) { throw e; }',
    'try { a(); } catch (e) { if (e instanceof X) return null; throw e; }',
    "try { a(); } catch (e) { log(e); reportError(e, { tags: {} }); }",
    'try { a(); } catch (e) { rethrowUnique(e); }',
    'try { a(); } catch {\n  // not reported: a missing file is null\n  return null;\n}',
    'p.catch((e) => { throw wrap(e); });',
    'p.catch((e) => reportError(e, { tags: {} }));',
    '// not reported: draining only\nawait body.catch(() => undefined);',
    'p\n  // not reported: best effort\n  .catch(() => undefined);',
    // Not a promise's catch: a method that takes two arguments, or a non-function.
    'list.catch(a, b);',
    'p.catch(handler);',
  ],
  invalid: [
    { code: 'try { a(); } catch (e) { logger.error(e); }', errors: swallowed },
    { code: 'try { a(); } catch {}', errors: swallowed },
    { code: 'try { a(); } catch { /* ignore */ }', errors: swallowed },
    { code: 'p.catch(() => null);', errors: swallowed },
    { code: 'p.catch((e) => { logger.warn(e); return null; });', errors: swallowed },
    // A throw inside a nested function doesn't leave the catch.
    { code: 'try { a(); } catch (e) { later(() => { throw e; }); }', errors: swallowed },
    // The marker needs a reason.
    { code: 'try { a(); } catch {\n  // not reported:\n}', errors: swallowed },
    // A marker two lines above doesn't count.
    { code: '// not reported: far away\n\np.catch(() => null);', errors: swallowed },
  ],
});
