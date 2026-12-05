// The frontend rule guards shared by apps/web and apps/website (rules audit, 2026-12-05; tightened
// after the review of #417). Each rule is named in docs/CONVENTIONS.md → "Frontend rules and their
// guards". An exception is an `eslint-disable-next-line <rule> -- <why>` on the line (or, for SVG
// art, `data-illustration="<why>"` on its <svg>).
//
// The rules follow values through `const`s declared in the same file (class strings, style objects,
// text), so moving a string into a constant doesn't hide it.

// ---------------------------------------------------------------------------
// Following values through consts
// ---------------------------------------------------------------------------

const unwrap = (node) => {
  let n = node;
  while (n && (n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression" || n.type === "TSNonNullExpression" || n.type === "ChainExpression")) {
    n = n.expression;
  }
  return n;
};

/** The variable `name` refers to at `node`, walking out through the scopes. */
function findVariable(context, node, name) {
  for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const v = scope.set.get(name);
    if (v) return v;
  }
  return null;
}

/** The initial value of a `const` an identifier names (in this file), or null. */
function constInit(context, id) {
  const v = findVariable(context, id, id.name);
  const def = v?.defs[0];
  if (def?.type !== "Variable" || def.parent?.kind !== "const" || def.node.id.type !== "Identifier") return null;
  return unwrap(def.node.init) ?? null;
}

const propName = (p) => {
  if (p.type !== "Property") return null;
  if (!p.computed && p.key.type === "Identifier") return p.key.name;
  if (p.key.type === "Literal") return String(p.key.value);
  return null;
};

/**
 * What an expression can hold, following consts: `X` → its init, `X.y` / `X['y']` → that property,
 * `X[k]` → every property / element, and the callback parameter of `CONST.map(…)` → each element.
 * Returns the resolved nodes (the expression itself when nothing resolves).
 */
function resolve(context, node, seen = new Set()) {
  const n = unwrap(node);
  if (!n || seen.has(n) || seen.size > 40) return [];
  seen.add(n);
  if (n.type === "Identifier") {
    const init = constInit(context, n);
    if (init) return resolve(context, init, seen);
    const elements = callbackElements(context, n, seen);
    if (elements) return elements;
    return [n];
  }
  if (n.type === "MemberExpression") {
    const objects = resolve(context, n.object, seen);
    const out = [];
    for (const o of objects) {
      if (o.type === "ObjectExpression") {
        const key = !n.computed && n.property.type === "Identifier" ? n.property.name : n.property.type === "Literal" ? String(n.property.value) : null;
        for (const p of o.properties) {
          if (p.type !== "Property") continue;
          if (key === null || propName(p) === key) out.push(...resolve(context, p.value, seen));
        }
      } else if (o.type === "ArrayExpression" && n.computed) {
        for (const el of o.elements) if (el) out.push(...resolve(context, el, seen));
      }
    }
    return out.length ? out : [n];
  }
  return [n];
}

/** `CONST.map((x) => …)`: `x` stands for each element of CONST. */
function callbackElements(context, id, seen) {
  const v = findVariable(context, id, id.name);
  const def = v?.defs[0];
  if (def?.type !== "Parameter") return null;
  const fn = def.node;
  const call = fn.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== fn || fn.params[0] !== def.name) return null;
  if (call.callee.type !== "MemberExpression" || !["map", "flatMap", "forEach", "filter", "find"].includes(call.callee.property.name)) return null;
  const arrays = resolve(context, call.callee.object, seen).filter((a) => a.type === "ArrayExpression");
  if (!arrays.length) return null;
  return arrays.flatMap((a) => a.elements.filter(Boolean).flatMap((el) => resolve(context, el, seen)));
}

/** Report each node once per file (a const used twice is one problem). */
function reportOnce(context) {
  const done = new Set();
  return (descriptor) => {
    const key = `${descriptor.messageId}:${descriptor.node?.range?.join("-") ?? JSON.stringify(descriptor.loc)}`;
    if (done.has(key)) return;
    done.add(key);
    context.report(descriptor);
  };
}

// ---------------------------------------------------------------------------
// Class strings
// ---------------------------------------------------------------------------
const CLASS_FUNCTIONS = new Set(["cn", "clsx", "cva", "twMerge", "classnames", "cx"]);
const CLASS_ATTRS = new Set(["className", "class"]);
/** A const named like a class list is checked where it is declared, wherever it is used. */
const CLASS_CONST_RE = /(?:^|_)CLASS(?:ES|NAME)?(?:_|$)|[a-z](?:Class|Classes|ClassName)$|^(?:className|classes)$/;

/** Every string fragment reachable in a class expression, following consts in this file. */
function collectStrings(node, out = [], context = null, seen = new Set()) {
  if (!node || seen.has(node)) return out;
  seen.add(node);
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") out.push({ node, value: node.value });
      break;
    case "TemplateLiteral":
      for (const q of node.quasis) out.push({ node: q, value: q.value.cooked ?? q.value.raw });
      for (const e of node.expressions) collectStrings(e, out, context, seen);
      break;
    case "JSXExpressionContainer":
      collectStrings(node.expression, out, context, seen);
      break;
    case "ConditionalExpression":
      collectStrings(node.consequent, out, context, seen);
      collectStrings(node.alternate, out, context, seen);
      break;
    case "LogicalExpression":
    case "BinaryExpression":
      collectStrings(node.left, out, context, seen);
      collectStrings(node.right, out, context, seen);
      break;
    case "ArrayExpression":
      for (const el of node.elements) collectStrings(el, out, context, seen);
      break;
    case "ObjectExpression": // clsx({ "pl-4": cond }) / cva variants
      for (const p of node.properties) {
        if (p.type !== "Property") continue;
        if (p.key.type === "Literal") collectStrings(p.key, out, context, seen);
        collectStrings(p.value, out, context, seen);
      }
      break;
    case "CallExpression": // nested cn(...) — handled by its own visitor, skip here
      break;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      collectStrings(node.expression, out, context, seen);
      break;
    case "Identifier":
    case "MemberExpression":
      if (context) {
        for (const r of resolve(context, node)) if (r !== node) collectStrings(r, out, context, seen);
      }
      break;
    default:
      break;
  }
  return out;
}

function calleeName(callee) {
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && callee.property.type === "Identifier") return callee.property.name;
  return null;
}

/** Calls `check(fragment)` for each class-string fragment: className attrs (consts followed), cn()/cva() args, class-named consts. */
function classStringVisitors(context, check) {
  return {
    JSXAttribute(node) {
      if (node.name.type === "JSXIdentifier" && CLASS_ATTRS.has(node.name.name) && node.value) {
        for (const f of collectStrings(node.value, [], context)) check(f);
      }
    },
    CallExpression(node) {
      const name = calleeName(node.callee);
      if (name && CLASS_FUNCTIONS.has(name)) {
        for (const arg of node.arguments) for (const f of collectStrings(arg, [], context)) check(f);
      }
    },
    VariableDeclarator(node) {
      if (node.id.type === "Identifier" && CLASS_CONST_RE.test(node.id.name) && node.init) {
        for (const f of collectStrings(unwrap(node.init), [], context)) check(f);
      }
    },
  };
}

/** Each class string as one unit: a className attribute's strings (consts followed), or one cn()/clsx() call's. */
function classUnitVisitors(context, check) {
  return {
    JSXAttribute(node) {
      if (node.name.type === "JSXIdentifier" && CLASS_ATTRS.has(node.name.name) && node.value) {
        const fragments = collectStrings(node.value, [], context);
        if (fragments.length) check(node, fragments);
      }
    },
    CallExpression(node) {
      const name = calleeName(node.callee);
      if (name && CLASS_FUNCTIONS.has(name)) {
        const fragments = node.arguments.flatMap((arg) => collectStrings(arg, [], context));
        if (fragments.length) check(node, fragments);
      }
    },
    VariableDeclarator(node) {
      if (node.id.type === "Identifier" && CLASS_CONST_RE.test(node.id.name) && node.init) {
        const fragments = collectStrings(unwrap(node.init), [], context);
        if (fragments.length) check(node, fragments);
      }
    },
  };
}

/** Strip variant prefixes (md:, hover:, [&>*]:), important (!) and negative (-) markers. */
function baseUtility(token) {
  let depth = 0;
  let lastColon = -1;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === "[") depth++;
    else if (c === "]") depth--;
    else if (c === ":" && depth === 0) lastColon = i;
  }
  let u = token.slice(lastColon + 1);
  u = u.replace(/^!/, "").replace(/!$/, "");
  u = u.replace(/^-/, "");
  return u;
}

// Physical → logical map. Order matters: longer prefixes first.
const PHYSICAL = [
  ["scroll-ml", "scroll-ms"], ["scroll-mr", "scroll-me"],
  ["scroll-pl", "scroll-ps"], ["scroll-pr", "scroll-pe"],
  ["rounded-tl", "rounded-ss"], ["rounded-tr", "rounded-se"],
  ["rounded-bl", "rounded-es"], ["rounded-br", "rounded-ee"],
  ["rounded-l", "rounded-s"], ["rounded-r", "rounded-e"],
  ["border-l", "border-s"], ["border-r", "border-e"],
  ["pl", "ps"], ["pr", "pe"], ["ml", "ms"], ["mr", "me"],
  ["left", "start"], ["right", "end"],
];

function physicalFix(util) {
  if (util === "text-left") return "text-start";
  if (util === "text-right") return "text-end";
  for (const [phys, logical] of PHYSICAL) {
    if (util === phys || util.startsWith(`${phys}-`)) {
      if ((phys === "left" || phys === "right" || /^(p|m)[lr]$|^scroll-/.test(phys)) && util === phys) return null;
      return logical + util.slice(phys.length);
    }
  }
  return null;
}

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white";
const COLOR_PREFIX =
  "bg|text|border(?:-[xytrblse])?|ring|ring-offset|fill|stroke|from|via|to|outline|divide|placeholder|caret|accent|shadow|decoration";
const PALETTE_RE = new RegExp(`^(?:${COLOR_PREFIX})-(?:${PALETTE})(?:-\\d{2,3})?(?:/(?:\\d{1,3}|\\[[^\\]]+\\]))?$`);
/** An arbitrary value on a colour utility: `bg-[red]`, `text-[navy]/50`, `border-[color:tomato]`. */
const ARBITRARY_COLOR_RE = new RegExp(`^(?:${COLOR_PREFIX})-\\[(?:color:)?([^\\]]+)\\]`);
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z])/;
const COLOR_FN_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const NAMED_COLORS = new Set([
  "black", "white", "red", "green", "blue", "yellow", "orange", "purple", "pink", "gray", "grey",
  "brown", "cyan", "magenta", "lime", "navy", "teal", "maroon", "olive", "silver", "gold", "indigo",
  "violet", "beige", "coral", "crimson", "salmon", "tomato", "khaki", "turquoise", "lavender", "aqua",
  "fuchsia", "plum", "orchid", "tan", "wheat", "ivory", "azure", "chocolate", "firebrick", "darkred",
  "darkblue", "darkgreen", "lightgray", "lightgrey", "darkgray", "darkgrey", "dimgray", "whitesmoke",
]);
/** Style keys that hold a colour (alone or inside a shorthand such as `border` or `boxShadow`). */
const COLOR_STYLE_KEY =
  /^(?:color|background(?:Color|Image)?|border(?:Top|Bottom|Left|Right|Inline|Block)?(?:Start|End)?(?:Color)?|outline(?:Color)?|fill|stroke|stopColor|floodColor|lightingColor|caretColor|accentColor|textDecorationColor|columnRuleColor|boxShadow|textShadow)$/;
/** SVG / element attributes that take a colour. `currentColor`, `none`, `var(…)` and `url(…)` are fine. */
const COLOR_ATTRS = new Set(["fill", "stroke", "stopColor", "floodColor", "lightingColor", "color"]);

/** What raw colour `value` holds — `hex`, `function` or `named` — or null. */
function rawColorIn(value, { named = false } = {}) {
  if (HEX_RE.test(value)) return "hex";
  if (COLOR_FN_RE.test(value)) return "function";
  if (named && value.toLowerCase().split(/[\s,()/]+/).some((w) => NAMED_COLORS.has(w))) return "named";
  return null;
}

/** The text of a style key: `marginLeft` or `"margin-left"`. */
function keyName(p) {
  if (p.type !== "Property") return null;
  if (p.key.type === "Identifier") return p.key.name;
  if (p.key.type === "Literal" && typeof p.key.value === "string") return p.key.value;
  return null;
}

const STYLE_CONST_RE = /(?:^|_)STYLES?(?:_|$)|[a-z]Styles?$|^styles?$/;

/** Style objects: `style={{…}}`, `style={CONST}` (followed), `const s: CSSProperties = {…}`, style-named consts. */
function styleObjectVisitors(context, check) {
  const seen = new Set();
  const once = (obj) => {
    if (obj?.type !== "ObjectExpression" || seen.has(obj)) return;
    seen.add(obj);
    check(obj);
  };
  return {
    JSXAttribute(node) {
      if (node.name.type === "JSXIdentifier" && node.name.name === "style" && node.value?.type === "JSXExpressionContainer") {
        for (const r of resolve(context, node.value.expression)) once(r);
      }
    },
    VariableDeclarator(node) {
      const ann = node.id.typeAnnotation?.typeAnnotation;
      const typeName = ann?.type === "TSTypeReference" ? context.sourceCode.getText(ann.typeName) : "";
      const init = unwrap(node.init);
      if (init?.type !== "ObjectExpression") return;
      if (/CSSProperties$/.test(typeName) || (node.id.type === "Identifier" && STYLE_CONST_RE.test(node.id.name))) once(init);
    },
  };
}

/** Physical style properties → their logical names (rules audit I4, 2026-12-05). */
const PHYSICAL_STYLE = {
  marginLeft: "marginInlineStart", marginRight: "marginInlineEnd",
  paddingLeft: "paddingInlineStart", paddingRight: "paddingInlineEnd",
  left: "insetInlineStart", right: "insetInlineEnd",
  borderLeft: "borderInlineStart", borderRight: "borderInlineEnd",
  borderLeftWidth: "borderInlineStartWidth", borderRightWidth: "borderInlineEndWidth",
  borderLeftColor: "borderInlineStartColor", borderRightColor: "borderInlineEndColor",
  borderLeftStyle: "borderInlineStartStyle", borderRightStyle: "borderInlineEndStyle",
  borderTopLeftRadius: "borderStartStartRadius", borderTopRightRadius: "borderStartEndRadius",
  borderBottomLeftRadius: "borderEndStartRadius", borderBottomRightRadius: "borderEndEndRadius",
  scrollMarginLeft: "scrollMarginInlineStart", scrollMarginRight: "scrollMarginInlineEnd",
  scrollPaddingLeft: "scrollPaddingInlineStart", scrollPaddingRight: "scrollPaddingInlineEnd",
};
const camelKey = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

const tokensOf = (fragments) => fragments.flatMap((f) => f.value.split(/\s+/).filter(Boolean));
const SCROLLING_RE = /^overflow(?:-[xy])?-(?:auto|scroll)$/;

/** Merge visitor objects: handlers for the same node type all run. */
function mergeVisitors(...visitors) {
  const out = {};
  for (const v of visitors) {
    for (const [type, fn] of Object.entries(v)) {
      const prev = out[type];
      out[type] = prev ? (node) => { prev(node); fn(node); } : fn;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/**
 * Code, not words: a key or identifier (`en`, `hr.payroll.view`, `workSystem`, `ADDITION`, `data-x`),
 * a number or a symbol. Anything with a space, a capital first letter or Arabic is words.
 */
// A lone lowercase word ("loading") is words; one with a hump or a separator (`workSystem`, `hr.view`) is code.
const CODE_RE = /^(?:[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*|[._:/#?=&-][a-zA-Z0-9]+)+|[A-Z0-9_]+|[a-z]{2}(?:-[A-Z]{2})?)$/;
/** A piece of an id or a path between `${…}`: `perm-module-`, `-panel`, `/en/`, `?status=`. */
const CODE_PIECE_RE = /^[a-z0-9]*(?:[-_.:/#?=&][a-z0-9]*)+$/;
/** Punctuation and symbols only: ` · `, `—`, `→`, `•`. */
const SYMBOLS_RE = /^[\p{P}\p{S}\p{Z}\s]+$/u;
function isWords(value) {
  const s = value.trim();
  if (!s || !/\p{L}/u.test(s)) return false;
  return !CODE_RE.test(s) && !CODE_PIECE_RE.test(s);
}

/** The attributes people read or hear (rules audit I2). */
const I18N_ATTRIBUTES = [
  "placeholder", "title", "alt", "label", "aria-label", "aria-description", "aria-valuetext",
  "aria-roledescription", "aria-placeholder", "[a-z]+Label", "description", "heading", "message",
  "hint", "emptyText", "noMatchesText", "tooltip", "caption", "subtitle",
];
const UI_ATTR_RE = new RegExp(`^(?:${I18N_ATTRIBUTES.join("|")})$`);
/** Object keys whose value reaches the screen: table headers, callApi's toasts, option labels… */
const UI_KEYS_RE =
  /^(?:header|label|title|placeholder|description|message|hint|emptyText|noMatchesText|tooltip|caption|subtitle|heading|successMessage|errorMessage|ariaLabel|aria-label|[a-z]+Label|[a-z]+Text|[a-z]+Message)$/;
/** A translation key: `ns.part…` (existence: the translation-keys guard test). */
const KEY_RE = /^[a-zA-Z][\w-]*(?:\.[\w-]+)+$/;

/** The words a value can hold (following consts), as `{ node, value }`. */
function wordsIn(context, node) {
  const out = [];
  for (const r of resolve(context, node)) {
    if (r.type === "Literal" && typeof r.value === "string" && isWords(r.value)) out.push({ node: r, value: r.value });
    else if (r.type === "TemplateLiteral") {
      for (const q of r.quasis) if (isWords(q.value.cooked ?? "")) out.push({ node: r, value: q.value.cooked });
    } else if (r.type === "ConditionalExpression") {
      out.push(...wordsIn(context, r.consequent), ...wordsIn(context, r.alternate));
    } else if (r.type === "LogicalExpression") {
      out.push(...wordsIn(context, r.left), ...wordsIn(context, r.right));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// e2e
// ---------------------------------------------------------------------------

/** The screens that open on "this month" when the URL names none (`/penalties`, `/${locale}/lateness`). */
const MONTH_SCREENS_RE = /^(?:\/(?:en|ar|\$\{\}))?\/(?:lateness|penalties)(?:[?#]|$)/;
/** Calls that read today's date (`Date.now()` for a unique name is not a month). */
const NOW_CALLS = new Set(["currentMonth", "todayIso", "monthOf", "schoolDay"]);

// ---------------------------------------------------------------------------
// The API's record types (type-aware): local/no-client-list-work and local/server-pickers
// ---------------------------------------------------------------------------

/** Where the API's record types are declared (`packages/shared/src/types`, or its build). */
const RECORD_FILE = /packages\/shared\/(?:src|dist)\/types\//;
/** The log's records, declared beside the audit actions (`packages/shared/src/audit.ts`). */
const AUDIT_FILE = /packages\/shared\/(?:src|dist)\/audit\.(?:d\.)?ts$/;
const AUDIT_RECORDS = new Set(["AuditEntry", "AuditActor"]);
/** Utility types that keep a record's fields (`Pick<Stage, 'id'>` is still a stage). */
const RECORD_WRAPPERS = new Set(["Pick", "Omit", "Partial", "Readonly", "Required"]);
/** Collections besides arrays whose last type argument is the element (`Map<K, V>` → V). */
const COLLECTIONS = new Set(["Map", "ReadonlyMap", "Set", "ReadonlySet", "Iterable", "IterableIterator", "Iterator", "MapIterator", "SetIterator", "ArrayIterator"]);

/**
 * The type checker's view of the API's record types, or null when the file is linted without type
 * information. `recordName(type)`: the record type's name (or "an API record's part" for an inline
 * part of one), else null. `recordArray(node)`: the name when `node` is an array of records.
 * `recordCollection(node)`: the same for any collection — an array, a `Map`'s values, a `Set`, an
 * iterator — and for an element type that is an intersection with a record (`Ref & { isActive }`).
 */
function apiRecordTypes(context) {
  const services = context.sourceCode.parserServices;
  if (!services?.program || !services.esTreeNodeToTSNodeMap) return null;
  const checker = services.program.getTypeChecker();
  const recordName = (t, { intersections = false } = {}) => {
    if (t.isUnion() || (intersections && t.isIntersection())) {
      for (const m of t.types) {
        const n = recordName(m, { intersections });
        if (n) return n;
      }
      return null;
    }
    // `Pick<Stage, 'id'>`, `Readonly<Employee>`…: the record inside.
    if (t.aliasSymbol && RECORD_WRAPPERS.has(t.aliasSymbol.getName()) && t.aliasTypeArguments?.[0]) {
      return recordName(t.aliasTypeArguments[0], { intersections });
    }
    const sym = t.aliasSymbol ?? t.getSymbol();
    const file = (sym?.declarations?.[0]?.getSourceFile().fileName ?? "").split("\\").join("/");
    if (AUDIT_FILE.test(file) && AUDIT_RECORDS.has(sym.getName())) return sym.getName();
    if (!RECORD_FILE.test(file)) return null;
    return sym.getName() === "__type" ? "an API record's part" : sym.getName();
  };
  const typeOf = (node) => {
    const tsNode = services.esTreeNodeToTSNodeMap.get(node);
    return tsNode ? checker.getTypeAtLocation(tsNode) : null;
  };
  const recordArray = (node) => {
    const type = typeOf(node);
    if (!type) return null;
    for (const p of type.isUnion() ? type.types : [type]) {
      if (!checker.isArrayType(p) && !checker.isTupleType(p)) continue;
      const [el] = checker.getTypeArguments(p);
      const name = el ? recordName(el) : null;
      if (name) return name;
    }
    return null;
  };
  const recordCollection = (node) => {
    const type = typeOf(node);
    if (!type) return null;
    for (const p of type.isUnion() ? type.types : [type]) {
      let el = null;
      if (checker.isArrayType(p) || checker.isTupleType(p)) [el] = checker.getTypeArguments(p);
      // (objectFlags & 4: a generic type's instance — only those have type arguments)
      else if (p.objectFlags & 4 && COLLECTIONS.has(p.getSymbol()?.getName() ?? "")) el = checker.getTypeArguments(p).at(-1) ?? null;
      const name = el ? recordName(el, { intersections: true }) : null;
      if (name) return name;
    }
    return null;
  };
  /** The name when `node` is a dictionary of records (`Record<string, Employee>`, an index signature). */
  const recordDictionary = (node) => {
    const type = typeOf(node);
    if (!type) return null;
    for (const p of type.isUnion() ? type.types : [type]) {
      for (const info of checker.getIndexInfosOfType(p)) {
        const name = recordName(info.type, { intersections: true });
        if (name) return name;
      }
    }
    return null;
  };
  return { recordName, recordArray, recordCollection, recordDictionary };
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const rules = {
  "no-physical-direction": {
    meta: {
      type: "problem",
      docs: { description: "Ban physical direction utilities and style properties; use logical ones so RTL mirrors." },
      messages: {
        physical: "'{{token}}' is a physical direction utility and breaks RTL. Use the logical utility '{{fix}}' instead.",
        styleKey: "'{{key}}' in a style object is physical and breaks RTL. Use '{{fix}}' instead.",
        styleValue: "'{{key}}: {{value}}' is physical and breaks RTL. Use '{{fix}}' instead.",
      },
      schema: [],
    },
    create(context) {
      const report = reportOnce(context);
      const classes = classStringVisitors(context, ({ node, value }) => {
        for (const token of value.split(/\s+/).filter(Boolean)) {
          const util = baseUtility(token);
          const fixedUtil = physicalFix(util);
          if (fixedUtil) {
            const at = token.lastIndexOf(util);
            const fix = token.slice(0, at) + fixedUtil + token.slice(at + util.length);
            report({ node, messageId: "physical", data: { token, fix } });
          }
        }
      });
      const checkStyle = (obj) => {
        for (const p of obj.properties) {
          const raw = keyName(p);
          if (!raw) continue;
          const key = camelKey(raw);
          if (PHYSICAL_STYLE[key]) {
            report({ node: p.key, messageId: "styleKey", data: { key: raw, fix: PHYSICAL_STYLE[key] } });
          } else if (key === "textAlign" || key === "float" || key === "clear") {
            for (const f of collectStrings(p.value, [], context)) {
              if (f.value === "left" || f.value === "right") {
                const fix = `${raw}: '${f.value === "left" ? "start" : "end"}'`;
                report({ node: f.node, messageId: "styleValue", data: { key: raw, value: f.value, fix } });
              }
            }
          }
          if (unwrap(p.value)?.type === "ObjectExpression") checkStyle(unwrap(p.value));
        }
      };
      return mergeVisitors(classes, styleObjectVisitors(context, checkStyle));
    },
  },

  "no-raw-colors": {
    meta: {
      type: "problem",
      docs: { description: "Ban raw colours (hex, colour functions, named colours, the Tailwind palette); use semantic design tokens." },
      messages: {
        hex: "Raw hex colour in '{{token}}'. Use a semantic token class (e.g. bg-primary, text-muted-foreground) or a CSS variable.",
        function: "Raw colour function in '{{token}}'. Use a semantic token class or a CSS variable (var(--primary)).",
        named: "Named colour in '{{token}}'. Use a semantic token class or a CSS variable (var(--primary)).",
        palette: "'{{token}}' uses the raw Tailwind palette. Use a semantic token class (e.g. bg-primary, text-muted-foreground, border-border).",
        style: "Raw colour '{{value}}' in a style object. Use a CSS variable (e.g. var(--primary)) or a token class.",
      },
      schema: [],
    },
    create(context) {
      const report = reportOnce(context);
      const classes = classStringVisitors(context, ({ node, value }) => {
        for (const token of value.split(/\s+/).filter(Boolean)) {
          const util = baseUtility(token);
          const raw = rawColorIn(token);
          const arbitrary = ARBITRARY_COLOR_RE.exec(util);
          if (raw) report({ node, messageId: raw, data: { token } });
          else if (PALETTE_RE.test(util)) report({ node, messageId: "palette", data: { token } });
          else if (arbitrary && NAMED_COLORS.has(arbitrary[1].toLowerCase())) report({ node, messageId: "named", data: { token } });
        }
      });
      const checkStyle = (obj) => {
        for (const p of obj.properties) {
          const key = keyName(p);
          const named = key !== null && COLOR_STYLE_KEY.test(camelKey(key));
          for (const f of collectStrings(p.value, [], context)) {
            if (rawColorIn(f.value, { named })) report({ node: f.node, messageId: "style", data: { value: f.value } });
          }
          if (unwrap(p.value)?.type === "ObjectExpression") checkStyle(unwrap(p.value));
        }
      };
      return mergeVisitors(classes, styleObjectVisitors(context, checkStyle));
    },
  },

  "no-raw-svg-colors": {
    meta: {
      type: "problem",
      docs: { description: "Ban raw colours in SVG / element colour attributes (fill, stroke, stopColor, color…)." },
      messages: {
        attr: "Raw colour {{name}}=\"{{value}}\". Use currentColor with a token class, or a CSS variable (var(--primary)). Drawn art: put data-illustration=\"<why>\" on its <svg>.",
        reason: "data-illustration needs its reason as text (why this art keeps fixed colours).",
      },
      schema: [],
    },
    create(context) {
      /** Inside `<svg data-illustration="why…">`: drawn art keeps its colours (reason on the element). */
      const inIllustration = (node) => {
        for (let n = node.parent; n; n = n.parent) {
          if (n.type !== "JSXElement") continue;
          const marked = n.openingElement.attributes.some((a) => a.type === "JSXAttribute" && a.name.name === "data-illustration");
          if (marked) return true;
        }
        return false;
      };
      return {
        JSXAttribute(node) {
          if (node.name.type !== "JSXIdentifier") return;
          if (node.name.name === "data-illustration") {
            const why = node.value?.type === "Literal" ? String(node.value.value) : "";
            if (why.trim().split(/\s+/).length < 4) context.report({ node, messageId: "reason" });
            return;
          }
          if (!COLOR_ATTRS.has(node.name.name) || !node.value || inIllustration(node)) return;
          for (const f of collectStrings(node.value, [], context)) {
            if (rawColorIn(f.value, { named: true })) {
              context.report({ node: f.node, messageId: "attr", data: { name: node.name.name, value: f.value } });
            }
          }
        },
      };
    },
  },

  "no-dark-variant": {
    meta: {
      type: "problem",
      docs: { description: "Light theme only (CLAUDE.md): no dark: variants, no dark colour scheme." },
      messages: {
        dark: "'{{token}}' is a dark-theme variant. The app is light theme only (CLAUDE.md → Design): drop it.",
        scheme: "A dark colour scheme. The app is light theme only (CLAUDE.md → Design).",
      },
      schema: [],
    },
    create(context) {
      const report = reportOnce(context);
      const classes = classStringVisitors(context, ({ node, value }) => {
        for (const token of value.split(/\s+/).filter(Boolean)) {
          const variants = token.slice(0, token.length - baseUtility(token).length).split(":");
          if (variants.includes("dark") || baseUtility(token) === "scheme-dark") report({ node, messageId: "dark", data: { token } });
        }
      });
      const checkStyle = (obj) => {
        for (const p of obj.properties) {
          const key = keyName(p);
          if (key && camelKey(key) === "colorScheme") {
            for (const f of collectStrings(p.value, [], context)) if (/\bdark\b/.test(f.value)) report({ node: f.node, messageId: "scheme" });
          }
        }
      };
      return mergeVisitors(classes, styleObjectVisitors(context, checkStyle), {
        // <meta name="color-scheme" content="dark">, colorScheme: 'dark' in metadata / viewport
        Property(node) {
          const key = keyName(node);
          if (key === "colorScheme") {
            for (const f of collectStrings(node.value, [], context)) if (/\bdark\b/.test(f.value)) report({ node: f.node, messageId: "scheme" });
          }
        },
      });
    },
  },

  "scrollbar-clean": {
    meta: {
      type: "problem",
      docs: { description: "Every scroll container carries scrollbar-clean (the thin, quiet scrollbar)." },
      messages: {
        missing: "'{{token}}' makes a scroll container: add 'scrollbar-clean' to the same class list (building-frontends → scrollbars).",
      },
      schema: [],
    },
    create(context) {
      const report = reportOnce(context);
      return classUnitVisitors(context, (node, fragments) => {
        const tokens = tokensOf(fragments);
        if (tokens.includes("scrollbar-clean")) return;
        const scrolling = tokens.find((t) => SCROLLING_RE.test(baseUtility(t)));
        if (scrolling) report({ node, messageId: "missing", data: { token: scrolling } });
      });
    },
  },

  "no-24-hour-time": {
    meta: {
      type: "problem",
      docs: { description: "Times show as 12-hour with AM/PM through the shared formatter (shared/lib/format.ts)." },
      messages: {
        clock: "{{what}} shows a 24-hour time. Times read 12-hour with AM/PM (ص/م): use formatTime / formatTimeOfDay from @/shared/lib/format.",
      },
      schema: [],
    },
    create(context) {
      const report = (node, what) => context.report({ node, messageId: "clock", data: { what } });
      /** Locales whose default clock is 12-hour (the app's: en, ar). Anything else reads 24-hour. */
      const TWELVE_HOUR = /^(?:en(?:-(?:US|EG|CA|AU|IN|PH|NZ))?|ar(?:-[A-Z]{2})?)(?:-u-.*)?$/;
      const timeOptions = (obj) =>
        obj?.type === "ObjectExpression" &&
        obj.properties.some((p) => ["hour", "timeStyle"].includes(keyName(p)) && !(keyName(p) === "hour" && false)) &&
        !obj.properties.some((p) => keyName(p) === "hour12" && p.value.type === "Literal" && p.value.value === true);
      const localeOf = (node) => {
        const r = node ? resolve(context, node)[0] : null;
        if (!r) return "default";
        if (r.type === "Literal" && typeof r.value === "string") return r.value;
        if (r.type === "ArrayExpression" && r.elements[0]?.type === "Literal") return String(r.elements[0].value);
        return null; // run-time locale: the app's own
      };
      return {
        Property(node) {
          const key = keyName(node);
          if (key === "hour12" && node.value.type === "Literal" && node.value.value === false) report(node, "'hour12: false'");
          if (key === "hourCycle") {
            for (const f of collectStrings(node.value, [], context)) if (/^h2[34]$/.test(f.value)) report(node, `'hourCycle: ${f.value}'`);
          }
        },
        Literal(node) {
          if (typeof node.value !== "string") return;
          // date-fns / dayjs patterns: HH, H:mm, kk anywhere in the pattern
          if (/(?:^|[^A-Za-z])(?:HH?|kk?)(?=[:.\s']|$)(?!\w)/.test(node.value) && /[Hk]{1,2}[:.]?m{0,2}/.test(node.value) && /(?:^|[^A-Za-z])(?:H{1,2}|k{1,2})(?:[:.]mm|$|\s)/.test(node.value)) {
            report(node, `The pattern '${node.value}'`);
          }
        },
        CallExpression(node) {
          const name = calleeName(node.callee);
          if (name === "toLocaleTimeString" || name === "toTimeString") report(node, `${name}()`);
          // toISOString().slice(11, 16): the UTC clock, 24-hour
          if ((name === "slice" || name === "substring" || name === "substr") && node.callee.type === "MemberExpression") {
            const obj = node.callee.object;
            const first = node.arguments[0];
            if (obj.type === "CallExpression" && calleeName(obj.callee) === "toISOString" && first?.type === "Literal" && first.value >= 11) {
              report(node, "toISOString().slice(11…)");
            }
          }
          // toLocaleString(locale, { hour… }) / Intl.DateTimeFormat(locale, { timeStyle… }) in a 24-hour locale
          if (name === "toLocaleString" || name === "toLocaleDateString" || name === "DateTimeFormat") {
            const [loc, opts] = node.arguments;
            const options = opts ? resolve(context, opts)[0] : null;
            const locale = localeOf(loc);
            if (timeOptions(options) && locale !== null && !TWELVE_HOUR.test(locale) && locale !== "default") {
              report(node, `A time in the '${locale}' locale`);
            }
          }
        },
        NewExpression(node) {
          if (calleeName(node.callee) !== "DateTimeFormat") return;
          const [loc, opts] = node.arguments;
          const options = opts ? resolve(context, opts)[0] : null;
          const locale = localeOf(loc);
          if (timeOptions(options) && locale !== null && !TWELVE_HOUR.test(locale) && locale !== "default") {
            report(node, `A time in the '${locale}' locale`);
          }
        },
      };
    },
  },

  "no-raw-table": {
    meta: {
      type: "problem",
      docs: { description: "Tables go through DataTable (docs/CONVENTIONS.md → Review 7)." },
      messages: {
        table: "A hand-written table ({{what}}). Lists go through DataTable (@/shared/components/data-table); a print or document view says why on the line above.",
      },
      schema: [],
    },
    create(context) {
      return {
        JSXOpeningElement(node) {
          if (node.name.type === "JSXIdentifier" && node.name.name === "table") {
            context.report({ node, messageId: "table", data: { what: "<table>" } });
            return;
          }
          for (const a of node.attributes) {
            if (a.type !== "JSXAttribute" || a.name.name !== "role" || !a.value) continue;
            for (const f of collectStrings(a.value, [], context)) {
              if (f.value === "table" || f.value === "grid" || f.value === "treegrid") {
                context.report({ node, messageId: "table", data: { what: `role="${f.value}"` } });
              }
            }
          }
        },
      };
    },
  },

  "no-raw-search-input": {
    meta: {
      type: "problem",
      docs: { description: "Search boxes go through SearchInput (lists) or PickerSearch (inside a picker)." },
      messages: {
        search:
          "A hand-made search box ({{why}}). Use SearchInput (@/shared/components/form/filter-controls) for a list, or PickerSearch (@/shared/components/ui/picker-search) inside a picker.",
      },
      schema: [],
    },
    create(context) {
      const SEARCHY = /\bsearch|\bfilter\b|\bfind\b|بحث|ابحث/i;
      return {
        JSXOpeningElement(node) {
          if (node.name.type !== "JSXIdentifier" || !["input", "Input", "TextField"].includes(node.name.name)) return;
          for (const a of node.attributes) {
            if (a.type !== "JSXAttribute" || !a.value) continue;
            const name = a.name.name;
            const values = collectStrings(a.value, [], context).map((f) => f.value);
            // a key passed to t(): t('x.searchPeople')
            const expr = a.value.type === "JSXExpressionContainer" ? unwrap(a.value.expression) : null;
            if (expr?.type === "CallExpression" && expr.arguments[0]) values.push(...collectStrings(expr.arguments[0], [], context).map((f) => f.value));
            let why = null;
            if (name === "type" && values.includes("search")) why = 'type="search"';
            else if (name === "role" && values.includes("searchbox")) why = 'role="searchbox"';
            else if (name === "enterKeyHint" && values.includes("search")) why = 'enterKeyHint="search"';
            else if ((name === "name" || name === "id") && values.some((v) => /^(?:q|search|query|term)$/i.test(v))) why = `${name}="${values[0]}"`;
            else if (["placeholder", "aria-label", "label"].includes(name) && values.some((v) => SEARCHY.test(v))) why = `a search ${name}`;
            if (why) {
              context.report({ node, messageId: "search", data: { why } });
              return;
            }
          }
        },
      };
    },
  },

  "e2e-explicit-month": {
    meta: {
      type: "problem",
      docs: { description: "Smoke specs open a fixed month with data, never 'this month' (docs/CONVENTIONS.md, CI 2026-12-01)." },
      messages: {
        noMonth:
          "This URL opens {{screen}} on this month, which is empty on the 1st. Name ?month= from data (a fixed past month, a run's month, the record the test created).",
        now: "{{what}} reads today, and it reaches a URL. Take the month from data (a fixed month, the record the test created). Where the record must be dated today, disable this on this line with that reason.",
      },
      schema: [],
    },
    create(context) {
      const report = reportOnce(context);
      /** The now-calls an expression is built from, following consts and local functions. */
      const nowCalls = (root) => {
        const found = [];
        const seen = new Set();
        const walk = (n) => {
          if (!n || typeof n.type !== "string" || seen.has(n)) return;
          seen.add(n);
          if (n.type === "CallExpression") {
            const name = calleeName(n.callee) ?? "";
            const arg = n.arguments[0];
            const fromNow = n.arguments.length === 0 || (arg?.type === "NewExpression" && arg.arguments.length === 0);
            if (NOW_CALLS.has(name) && fromNow) found.push(n);
          }
          if (n.type === "NewExpression" && n.callee.type === "Identifier" && n.callee.name === "Date" && n.arguments.length === 0) found.push(n);
          if (n.type === "Identifier") {
            const v = findVariable(context, n, n.name);
            const def = v?.defs[0];
            if (def?.type === "Variable" && def.node.init) walk(def.node.init);
            return;
          }
          for (const [k, v] of Object.entries(n)) {
            if (k === "parent") continue;
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === "object") walk(v);
          }
        };
        walk(root);
        return found;
      };
      /** Every text a URL expression can be (`${}` for what can't be known), following consts, loops and local helpers. */
      const urls = (node, depth = 0) => {
        const n = unwrap(node);
        if (!n || depth > 8) return ["${}"];
        if (n.type === "Literal" && typeof n.value === "string") return [n.value];
        if (n.type === "TemplateLiteral") {
          let acc = [""];
          n.quasis.forEach((q, i) => {
            acc = acc.map((a) => a + (q.value.cooked ?? q.value.raw));
            if (i < n.expressions.length) {
              const parts = urls(n.expressions[i], depth + 1);
              acc = acc.flatMap((a) => parts.slice(0, 12).map((p) => a + p));
            }
          });
          return acc;
        }
        if (n.type === "ConditionalExpression") return [...urls(n.consequent, depth + 1), ...urls(n.alternate, depth + 1)];
        if (n.type === "BinaryExpression" && n.operator === "+") {
          const l = urls(n.left, depth + 1);
          const r = urls(n.right, depth + 1);
          return l.flatMap((a) => r.map((b) => a + b));
        }
        if (n.type === "Identifier") {
          const v = findVariable(context, n, n.name);
          const def = v?.defs[0];
          if (def?.type === "Variable") {
            const decl = def.node;
            if (decl.init) return urls(decl.init, depth + 1);
            // for (const path of ['', '/penalties'])
            const loop = decl.parent?.parent;
            if (loop?.type === "ForOfStatement" && unwrap(loop.right)?.type === "ArrayExpression") {
              return unwrap(loop.right).elements.flatMap((el) => urls(el, depth + 1));
            }
          }
          return ["${}"];
        }
        if (n.type === "CallExpression" && n.callee.type === "Identifier") {
          // a local helper: (status) => `/en/penalties?status=${status}`
          const v = findVariable(context, n.callee, n.callee.name);
          const def = v?.defs[0];
          let fn = def?.type === "FunctionName" ? def.node : def?.type === "Variable" ? unwrap(def.node.init) : null;
          if (fn && (fn.type === "ArrowFunctionExpression" || fn.type === "FunctionExpression" || fn.type === "FunctionDeclaration")) {
            if (fn.body.type !== "BlockStatement") return urls(fn.body, depth + 1);
            const returns = fn.body.body.filter((s) => s.type === "ReturnStatement" && s.argument);
            if (returns.length) return returns.flatMap((s) => urls(s.argument, depth + 1));
          }
        }
        return ["${}"];
      };
      const checkUrlText = (node, texts) => {
        for (const url of texts) {
          if (MONTH_SCREENS_RE.test(url) && !/[?&](?:month|penalty)=/.test(url)) {
            report({ node, messageId: "noMonth", data: { screen: url.split("?")[0] } });
            return;
          }
        }
      };
      const checkNow = (node) => {
        for (const call of nowCalls(node)) report({ node: call, messageId: "now", data: { what: context.sourceCode.getText(call) } });
      };
      return {
        CallExpression(node) {
          const name = calleeName(node.callee);
          if (!["goto", "waitForURL"].includes(name) || node.callee.type !== "MemberExpression" || !node.arguments[0]) return;
          const arg = node.arguments[0];
          checkNow(arg);
          checkUrlText(arg, urls(arg));
        },
        // A month-screen URL written anywhere (a helper's argument, a list of paths…)
        Literal(node) {
          if (typeof node.value === "string" && node.parent?.type !== "TemplateLiteral") checkUrlText(node, [node.value]);
        },
        TemplateLiteral(node) {
          const text = node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("${}");
          if (!MONTH_SCREENS_RE.test(text)) return;
          checkUrlText(node, [text]);
          checkNow(node);
        },
      };
    },
  },

  "require-disable-reason": {
    meta: {
      type: "problem",
      docs: { description: "Every eslint-disable, inline rule override and @ts- directive says why." },
      messages: {
        bare: "This {{what}} has no reason. Say why after ' -- ' (e.g. `// eslint-disable-next-line rule -- the reason, in words`).",
        trivial: "This {{what}}'s reason ('{{reason}}') says nothing. Say why in words (at least three).",
      },
      schema: [],
    },
    create(context) {
      const MIN_WORDS = 3;
      const check = (comment, what, reason) => {
        if (reason === null || !reason.trim()) {
          context.report({ loc: comment.loc, messageId: "bare", data: { what } });
        } else if (reason.trim().split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length < MIN_WORDS) {
          context.report({ loc: comment.loc, messageId: "trivial", data: { what, reason: reason.trim() } });
        }
      };
      return {
        Program() {
          for (const comment of context.sourceCode.getAllComments()) {
            const text = comment.value.trim().replace(/^\*\s*/, "");
            const dash = text.indexOf("--");
            const reason = dash >= 0 ? text.slice(dash + 2) : null;
            if (/^eslint-disable(?:-next-line|-line)?(?:\s|$)/.test(text)) check(comment, "eslint-disable", reason);
            // /* eslint some-rule: off */ — an inline override of the config
            else if (/^eslint\s+[@\w/-]+\s*:/.test(text)) check(comment, "inline rule override", reason);
            else if (/^@ts-(?:ignore|expect-error|nocheck)\b/.test(text)) {
              const rest = text.replace(/^@ts-(?:ignore|expect-error|nocheck)\b\s*:?\s*/, "").replace(/^--\s*/, "");
              check(comment, text.match(/^@ts-[\w-]+/)[0], rest || null);
            }
          }
        },
      };
    },
  },

  "ui-text": {
    meta: {
      type: "problem",
      docs: { description: "Text people read comes from t(): through consts, object options (headers, toasts, labels) and translator calls." },
      messages: {
        flows: "'{{value}}' reaches the screen through {{via}}. Put it in the locale files and pass t('…').",
        option: "'{{value}}' is the {{key}} people read. Put it in the locale files and pass t('…').",
        key: "{{callee}}('{{value}}') is not a translation key. Pass a key from the locale files (`ns.part…`).",
      },
      schema: [
        {
          type: "object",
          properties: {
            translators: { type: "array", items: { type: "string" } },
            /** Translators bound to a namespace (`tb('bold')`): their argument is the rest of a key. */
            scopedTranslators: { type: "array", items: { type: "string" } },
          },
          additionalProperties: false,
        },
      ],
    },
    create(context) {
      const report = reportOnce(context);
      const translators = new Set(context.options[0]?.translators ?? ["t"]);
      const scoped = new Set(context.options[0]?.scopedTranslators ?? []);
      const isTranslatorCall = (call) => {
        const c = call.callee;
        if (c.type === "Identifier") return translators.has(c.name) || scoped.has(c.name);
        return c.type === "MemberExpression" && !c.computed && c.property.name === "t";
      };
      /** Skeleton sample text (`<SkeletonProse>` renders it transparent and aria-hidden) and <style>/<script> bodies are not read. */
      const unread = (node) => {
        for (let n = node.parent; n; n = n.parent) {
          if (n.type !== "JSXElement") continue;
          const name = n.openingElement.name.type === "JSXIdentifier" ? n.openingElement.name.name : "";
          if (/^Skeleton/.test(name) || name === "style" || name === "script") return true;
        }
        return false;
      };
      const flows = (expr, via) => {
        if (!expr || expr.type === "JSXEmptyExpression") return;
        const e = unwrap(expr);
        // Inline literals are the i18next rule's; this follows what it can't see.
        if (e.type === "Literal" || e.type === "TemplateLiteral") return;
        for (const w of wordsIn(context, e)) {
          if (w.node === e) continue;
          report({ node: expr, messageId: "flows", data: { value: w.value.trim().slice(0, 40), via } });
        }
      };
      return {
        JSXExpressionContainer(node) {
          const parent = node.parent;
          if (unread(node)) return;
          if (parent.type === "JSXElement" || parent.type === "JSXFragment") flows(node.expression, `{${context.sourceCode.getText(node.expression).slice(0, 30)}}`);
          else if (parent.type === "JSXAttribute" && parent.name.type === "JSXIdentifier" && UI_ATTR_RE.test(parent.name.name)) {
            flows(node.expression, `${parent.name.name}={…}`);
          }
        },
        Property(node) {
          const key = keyName(node);
          if (!key || !UI_KEYS_RE.test(key)) return;
          // sonner's `classNames: { title: '…' }` holds classes
          const holder = node.parent?.parent;
          if (holder?.type === "Property" && /^class(?:Names?|es)$/.test(keyName(holder) ?? "")) return;
          const v = unwrap(node.value);
          const values = v.type === "Literal" || v.type === "TemplateLiteral" || v.type === "ConditionalExpression" || v.type === "LogicalExpression" ? wordsIn(context, v) : [];
          for (const w of values) report({ node: w.node, messageId: "option", data: { value: w.value.trim().slice(0, 40), key } });
        },
        CallExpression(node) {
          if (!isTranslatorCall(node)) return;
          const arg = unwrap(node.arguments[0]);
          const callee = context.sourceCode.getText(node.callee);
          const shape = node.callee.type === "Identifier" && scoped.has(node.callee.name) ? /^[a-zA-Z][\w-]*(?:\.[\w-]+)*$/ : KEY_RE;
          if (arg?.type === "Literal" && typeof arg.value === "string" && !shape.test(arg.value)) {
            report({ node: arg, messageId: "key", data: { callee, value: arg.value.slice(0, 40) } });
          }
          if (arg?.type === "TemplateLiteral" && !/^[a-zA-Z][\w-]*\./.test(arg.quasis[0].value.cooked ?? "") && arg.quasis[0].value.cooked !== "") {
            report({ node: arg, messageId: "key", data: { callee, value: `${arg.quasis[0].value.cooked}…` } });
          }
        },
      };
    },
  },

  "no-client-list-work": {
    meta: {
      type: "problem",
      docs: { description: "No filtering, sorting, paging or totalling of API records in the browser (owner, 2026-11-21): the API does it." },
      messages: {
        method: "`.{{method}}()` on {{type}}[] — records from the API. The API filters, sorts, pages and totals lists: ask it (a query parameter, a total in the response). A record's own parts (its levels, its lines on a payslip) say why on the line above.",
        loop: "A total added up over {{type}}[] — records from the API. Totals over a list come from the API.",
      },
      schema: [],
    },
    create(context) {
      const records = apiRecordTypes(context);
      if (!records) return {};
      /** The record type name when `node` is an array of API records, else null. */
      const { recordArray } = records;
      const METHODS = new Set(["filter", "sort", "toSorted", "reduce", "reduceRight", "slice", "splice", "toSpliced"]);
      const accumulates = (body) => {
        let found = false;
        const walk = (n) => {
          if (found || !n || typeof n.type !== "string") return;
          if (n.type === "AssignmentExpression" && (n.operator === "+=" || n.operator === "-=")) found = true;
          if (n.type === "UpdateExpression") found = true;
          if (n.type.startsWith("Function") || n.type === "ArrowFunctionExpression") return;
          for (const [k, v] of Object.entries(n)) {
            if (k === "parent") continue;
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === "object") walk(v);
          }
        };
        walk(body);
        return found;
      };
      return {
        CallExpression(node) {
          const c = node.callee;
          if (c.type !== "MemberExpression" || c.computed || !METHODS.has(c.property.name)) return;
          if (c.property.name === "slice" && node.arguments.length === 0) return; // a copy
          const type = recordArray(c.object);
          if (type) context.report({ node: c.property, messageId: "method", data: { method: c.property.name, type } });
        },
        ForOfStatement(node) {
          const type = recordArray(node.right);
          if (type && accumulates(node.body)) context.report({ node: node.right, messageId: "loop", data: { type } });
        },
        ForStatement(node) {
          // for (let i = 0; i < rows.length; i++) total += …
          const test = node.test;
          const len = test?.type === "BinaryExpression" && test.right.type === "MemberExpression" && test.right.property.name === "length" ? test.right.object : null;
          const type = len ? recordArray(len) : null;
          if (type && accumulates(node.body)) context.report({ node: len, messageId: "loop", data: { type } });
        },
      };
    },
  },
  // D38: a picker over records searches on the server (CONVENTIONS → Lists). Type-aware: a fixed
  // `options` / `groups` list built from the API's record types — directly, through `const`s and
  // `let`s never reassigned, `.map` / `.flatMap`, spreads, `[...map.values()]`, `Object.entries` /
  // `Object.values` of a dictionary, `useMemo` (any function form), a local no-argument helper's
  // return or a helper's arguments — fails, and so does a hand-made `server={{ options: records… }}`.
  // Static and config arrays pass. Not seen (review checks them): options kept in `useState`, built
  // in a custom hook, or mapped elsewhere and passed down already typed as options.
  "server-pickers": {
    meta: {
      type: "problem",
      docs: { description: "A picker over records asks the API as the person types (`server`), never a fixed list of loaded records (D38)." },
      messages: {
        records:
          "`{{prop}}` built from {{type}} — records from the API. A picker over records searches on the server: pass `server={useServerOptions({ load: (search) => GET_…({ search, limit: PICKER_PAGE }), toOption })}` instead of a fixed list (CONVENTIONS → Lists, D38). A short list fully loaded by design (one record's own parts) says why on the line above.",
      },
      schema: [],
    },
    create(context) {
      const records = apiRecordTypes(context);
      if (!records) return {};
      const report = reportOnce(context);
      const LIST_PROPS = new Set(["options", "groups"]);
      /** Methods whose result is still the list (one option per record). */
      const LIST_METHODS = new Set(["map", "flatMap", "filter", "slice", "concat", "toSorted", "sort", "toReversed", "reverse", "flat", "values", "entries"]);
      /** A variable's initial value: a `const`, or a `let` never assigned again. */
      const initOf = (id) => {
        const v = findVariable(context, id, id.name);
        const def = v?.defs[0];
        if (def?.type !== "Variable" || def.node.id.type !== "Identifier" || !def.node.init) return null;
        if (def.parent?.kind === "let" && v.references.some((r) => r.isWrite() && !r.init)) return null;
        if (def.parent?.kind !== "const" && def.parent?.kind !== "let") return null;
        return unwrap(def.node.init);
      };
      /** The function a local name stands for (`function build() {}` or `const build = () => …`). */
      const localFunction = (id) => {
        const def = findVariable(context, id, id.name)?.defs[0];
        if (def?.type === "FunctionName") return def.node;
        const init = def?.type === "Variable" ? initOf(id) : null;
        return init?.type === "ArrowFunctionExpression" || init?.type === "FunctionExpression" ? init : null;
      };
      /** What a function returns: its expression body, or each `return`'s value (not nested functions'). */
      const returnsOf = (fn) => {
        if (!fn || !/Function/.test(fn.type)) return [];
        if (fn.body.type !== "BlockStatement") return [fn.body];
        const out = [];
        const walk = (s) => {
          if (!s || typeof s.type !== "string" || /Function/.test(s.type)) return;
          if (s.type === "ReturnStatement") {
            if (s.argument) out.push(s.argument);
            return;
          }
          for (const [k, v] of Object.entries(s)) {
            if (k === "parent") continue;
            if (Array.isArray(v)) v.forEach(walk);
            else if (v && typeof v === "object") walk(v);
          }
        };
        fn.body.body.forEach(walk);
        return out;
      };
      /** The first collection of records `node` is built from (following consts), else null. */
      const source = (node, seen = new Set()) => {
        const n = unwrap(node);
        if (!n || seen.has(n) || seen.size > 60) return null;
        seen.add(n);
        const own = n.type === "Identifier" || n.type === "MemberExpression" || n.type === "CallExpression" ? records.recordCollection(n) : null;
        if (own) return own;
        const first = (list) => {
          for (const x of list) {
            const found = x ? source(x, seen) : null;
            if (found) return found;
          }
          return null;
        };
        switch (n.type) {
          case "Identifier": {
            const init = initOf(n);
            return init ? source(init, seen) : null;
          }
          case "CallExpression": {
            const c0 = n.callee;
            // `useMemo(() => records.map(…), deps)` (any function form): what the callback returns.
            if (c0.type === "Identifier" && c0.name === "useMemo") return first(returnsOf(n.arguments[0]));
            // `build()`: a local helper with no arguments — what it returns.
            if (c0.type === "Identifier" && n.arguments.length === 0) {
              const fn = localFunction(c0);
              if (fn) return first(returnsOf(fn));
            }
            // `Object.entries(byId)` / `Object.values(byId)`: a dictionary of records.
            if (
              c0.type === "MemberExpression" && !c0.computed && c0.object.type === "Identifier" && c0.object.name === "Object" &&
              (c0.property.name === "entries" || c0.property.name === "values") && n.arguments[0]
            ) {
              const dict = records.recordDictionary(n.arguments[0]);
              if (dict) return dict;
            }
            // A callback's body is about one element; the collection is the receiver of a method that
            // keeps the list (`records.map(…)`, not `records.find(…)`) or an argument.
            const args = n.arguments.filter((a) => a.type !== "ArrowFunctionExpression" && a.type !== "FunctionExpression");
            const c = n.callee;
            const keepsList = c.type === "MemberExpression" && !c.computed && LIST_METHODS.has(c.property.name);
            return first([keepsList ? c.object : null, ...args]);
          }
          case "ArrayExpression":
            return first(n.elements);
          case "SpreadElement":
            return source(n.argument, seen);
          case "ObjectExpression":
            return first(n.properties.map((p) => (p.type === "Property" ? p.value : p)));
          case "ConditionalExpression":
            return first([n.consequent, n.alternate]);
          case "LogicalExpression":
            return first([n.left, n.right]);
          default:
            return null;
        }
      };
      /** The object literals a `server={…}` value can be (a hand-made `ServerOptions`). */
      const serverObjects = (node, seen = new Set()) => {
        const n = unwrap(node);
        if (!n || seen.has(n)) return [];
        seen.add(n);
        if (n.type === "ObjectExpression") return [n];
        if (n.type === "Identifier") {
          const init = initOf(n);
          return init ? serverObjects(init, seen) : [];
        }
        if (n.type === "ConditionalExpression") return [...serverObjects(n.consequent, seen), ...serverObjects(n.alternate, seen)];
        if (n.type === "LogicalExpression") return [...serverObjects(n.left, seen), ...serverObjects(n.right, seen)];
        return [];
      };
      const check = (node, prop, value) => {
        const type = source(value);
        if (type) report({ node, messageId: "records", data: { prop, type: `${type}[]` } });
      };
      return {
        JSXAttribute(node) {
          const el = node.parent;
          const tag = el?.name?.type === "JSXIdentifier" ? el.name.name : el?.name?.type === "JSXMemberExpression" ? el.name.property.name : "";
          // Components only (a capital first letter); DOM elements take no options.
          if (!/^[A-Z]/.test(tag) || node.name.type !== "JSXIdentifier") return;
          const expr = node.value?.type === "JSXExpressionContainer" ? node.value.expression : null;
          if (!expr || expr.type === "JSXEmptyExpression") return;
          const prop = node.name.name;
          if (LIST_PROPS.has(prop)) check(node, prop, expr);
          else if (prop === "server") {
            for (const obj of serverObjects(expr)) {
              for (const p of obj.properties) {
                if (p.type === "Property" && LIST_PROPS.has(propName(p) ?? "")) check(p, `server.${propName(p)}`, p.value);
              }
            }
          }
        },
      };
    },
  },
};

export const localPlugin = { meta: { name: "local" }, rules };

// ---------------------------------------------------------------------------
// i18next/no-literal-string options (rules audit I2): every string inside JSX, the attributes
// people read, template literals too. `extraCallees`: each app's translators bound to other names.
// ---------------------------------------------------------------------------
export { I18N_ATTRIBUTES };
export function i18nLiteralOptions({ extraCallees = [] } = {}) {
  return {
    mode: "jsx-only",
    "jsx-attributes": { include: I18N_ATTRIBUTES },
    // <style> holds CSS, not words.
    "jsx-components": { exclude: ["Trans", "style"] },
    "should-validate-template": true,
    // Codes are not words: `['en', 'ar'] as const`, keys, enum values (the defaults stay).
    words: { exclude: ["[0-9!-/:-@[-`{-~]+", "[A-Z_-]+", /^\p{Emoji}+$/u, SYMBOLS_RE, CODE_RE, CODE_PIECE_RE] },
    callees: {
      exclude: [
        // the plugin's defaults, less the generic DOM ones it doesn't need here
        "i18n(ext)?", "t", "require", "addEventListener", "removeEventListener", "postMessage",
        "getElementById", "includes", "indexOf", "endsWith", "startsWith",
        // class strings and permission keys
        "cn", "clsx", "cva", "twMerge", "can", "canAny",
        ...extraCallees,
      ],
    },
    // input props passed as objects (`{ type: 'email', autoComplete: 'email' }`) are not words
    "object-properties": {
      exclude: ["[A-Z_-]+", "rel", "target", "type", "inputMode", "autoComplete", "dir", "data-testid"],
    },
  };
}
