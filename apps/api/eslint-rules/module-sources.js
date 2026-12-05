// @ts-check
/**
 * Every way a file can pull in a module by name — for rules that ban a module outright:
 * `import … from 'm'`, `import('m')`, `require('m')`, `export … from 'm'`, `export * from 'm'` and
 * TypeScript's `import x = require('m')`. `check(sourceNode, name)` is called with the string node.
 */

/** @param {any} node @returns {string | null} */
const stringValue = (node) =>
  node && node.type === 'Literal' && typeof node.value === 'string'
    ? node.value
    : node && node.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis[0].value.cooked
      : null;

/**
 * @param {(source: any, name: string) => void} check
 * @returns {Record<string, (node: any) => void>}
 */
function moduleSourceVisitors(check) {
  /** @param {any} source */
  const visit = (source) => {
    const name = stringValue(source);
    if (name !== null) check(source, name);
  };
  return {
    ImportDeclaration: (node) => visit(node.source),
    ImportExpression: (node) => visit(node.source),
    ExportNamedDeclaration: (node) => node.source && visit(node.source),
    ExportAllDeclaration: (node) => visit(node.source),
    TSImportEqualsDeclaration: (node) => {
      if (node.moduleReference.type === 'TSExternalModuleReference') visit(node.moduleReference.expression);
    },
    CallExpression: (node) => {
      if (node.callee.type === 'Identifier' && node.callee.name === 'require') visit(node.arguments[0]);
    },
  };
}

module.exports = { moduleSourceVisitors, stringValue };
