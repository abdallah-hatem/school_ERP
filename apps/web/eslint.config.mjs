// ESLint 9 flat config — Next.js (App Router) + TypeScript + Tailwind + shadcn/ui
// House config (building-frontends → lint.md). Folder constants adapted to this repo:
// UI kit in src/shared/components/ui, API layer in src/lib, modules in src/modules/<name>
// (CLAUDE.md overrides 2 and 4; docs/ARCHITECTURE.md → Frontend).
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";
import i18next from "eslint-plugin-i18next";
import boundaries from "eslint-plugin-boundaries";
import prettier from "eslint-config-prettier/flat";

// ---------------------------------------------------------------------------
// Shared file globs
// ---------------------------------------------------------------------------
const SOURCE = ["app/**/*.{ts,tsx,js,jsx}", "src/**/*.{ts,tsx,js,jsx}"];
const TS = ["**/*.{ts,tsx,mts,cts}"];
const TESTS = [
  "**/*.{test,spec}.{ts,tsx,js,jsx}",
  "**/__tests__/**",
  "e2e/**",
  "tests/**",
];
const CONFIGS = ["*.config.{js,mjs,cjs,ts,mts}", "**/*.config.{js,mjs,cjs,ts,mts}"];
const UI_KIT = ["src/shared/components/ui/**"];
// The transport (src/lib) plus each module's "use server" endpoints file.
const API_LAYER = ["src/lib/**", "src/modules/*/apis.ts"];

// ---------------------------------------------------------------------------
// Class-string helpers (shared by the Tailwind rules)
// ---------------------------------------------------------------------------
const CLASS_FUNCTIONS = new Set(["cn", "clsx", "cva", "twMerge", "classnames", "cx"]);
const CLASS_ATTRS = new Set(["className", "class"]);

/** Collect every string fragment (Literal / TemplateLiteral quasi) reachable in a class expression. */
function collectStrings(node, out = []) {
  if (!node) return out;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") out.push({ node, value: node.value });
      break;
    case "TemplateLiteral":
      for (const q of node.quasis) out.push({ node: q, value: q.value.cooked ?? q.value.raw });
      for (const e of node.expressions) collectStrings(e, out);
      break;
    case "JSXExpressionContainer":
      collectStrings(node.expression, out);
      break;
    case "ConditionalExpression":
      collectStrings(node.consequent, out);
      collectStrings(node.alternate, out);
      break;
    case "LogicalExpression":
    case "BinaryExpression":
      collectStrings(node.left, out);
      collectStrings(node.right, out);
      break;
    case "ArrayExpression":
      for (const el of node.elements) collectStrings(el, out);
      break;
    case "ObjectExpression": // clsx({ "pl-4": cond }) / cva variants
      for (const p of node.properties) {
        if (p.type !== "Property") continue;
        if (p.key.type === "Literal") collectStrings(p.key, out);
        collectStrings(p.value, out);
      }
      break;
    case "CallExpression": // nested cn(...) — handled by its own visitor, skip here
      break;
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      collectStrings(node.expression, out);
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

/** Visitor factory: call `check(fragment)` for each class-string fragment in className attrs and cn()/clsx()/cva()/twMerge() args. */
function classStringVisitors(check) {
  return {
    JSXAttribute(node) {
      if (node.name.type === "JSXIdentifier" && CLASS_ATTRS.has(node.name.name) && node.value) {
        for (const f of collectStrings(node.value)) check(f);
      }
    },
    CallExpression(node) {
      const name = calleeName(node.callee);
      if (name && CLASS_FUNCTIONS.has(name)) {
        for (const arg of node.arguments) for (const f of collectStrings(arg)) check(f);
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
    // exact (rounded-l, border-r) or followed by "-" (pl-4, left-0, border-l-2, rounded-tl-lg)
    if (util === phys || util.startsWith(`${phys}-`)) {
      // `left`/`right` only exist with a value (left-0); bare pl/ml etc. are not classes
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
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z])/;

// Colour functions, named colours and SVG colour attributes (rules audit U1, 2026-12-05).
/** Files whose SVG art keeps fixed colours (no-raw-svg-colors is off there), each with why. */
const ILLUSTRATIONS = [
  { file: "src/core/auth/components/sign-in-illustration.tsx", why: "The sign-in page's drawn scene: artwork, not UI chrome." },
  { file: "src/shared/components/errors/error-art.tsx", why: "The 404/error art: fixed teal and sunflower shapes and gradients." },
  { file: "src/app/global-error.tsx", why: "Renders when the root layout failed: no app CSS, so no tokens to use." },
];
const COLOR_FN_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const NAMED_COLORS = new Set([
  "black", "white", "red", "green", "blue", "yellow", "orange", "purple", "pink", "gray", "grey",
  "brown", "cyan", "magenta", "lime", "navy", "teal", "maroon", "olive", "silver", "gold", "indigo",
  "violet", "beige", "coral", "crimson", "salmon", "tomato", "khaki", "turquoise", "lavender",
]);
/** Style keys that hold a colour (alone or inside a shorthand such as `border` or `boxShadow`). */
const COLOR_STYLE_KEY =
  /^(?:color|background(?:Color)?|border(?:Top|Bottom|Left|Right|Inline|Block)?(?:Start|End)?(?:Color)?|outline(?:Color)?|fill|stroke|stopColor|floodColor|lightingColor|caretColor|accentColor|textDecorationColor|columnRuleColor|boxShadow|textShadow)$/;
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
  if (p.key.type === "Identifier") return p.key.name;
  if (p.key.type === "Literal" && typeof p.key.value === "string") return p.key.value;
  return null;
}

/** `style={{…}}` objects and `const s: CSSProperties = {…}`: calls `check(object)` for each. */
function styleObjectVisitors(context, check) {
  return {
    JSXAttribute(node) {
      if (
        node.name.type === "JSXIdentifier" &&
        node.name.name === "style" &&
        node.value?.type === "JSXExpressionContainer" &&
        node.value.expression.type === "ObjectExpression"
      ) {
        check(node.value.expression);
      }
    },
    VariableDeclarator(node) {
      const ann = node.id.typeAnnotation?.typeAnnotation;
      const typeName = ann?.type === "TSTypeReference" ? context.sourceCode.getText(ann.typeName) : "";
      if (/CSSProperties$/.test(typeName) && node.init?.type === "ObjectExpression") check(node.init);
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

/** Each class string as one unit: a `className` attribute's own strings, or one cn()/clsx() call's. */
function classUnitVisitors(check) {
  return {
    JSXAttribute(node) {
      if (node.name.type === "JSXIdentifier" && CLASS_ATTRS.has(node.name.name) && node.value) {
        const fragments = collectStrings(node.value);
        if (fragments.length) check(node, fragments);
      }
    },
    CallExpression(node) {
      const name = calleeName(node.callee);
      if (name && CLASS_FUNCTIONS.has(name)) {
        const fragments = node.arguments.flatMap((arg) => collectStrings(arg));
        if (fragments.length) check(node, fragments);
      }
    },
  };
}

const tokensOf = (fragments) => fragments.flatMap((f) => f.value.split(/\s+/).filter(Boolean));
const SCROLLING_RE = /^overflow(?:-[xy])?-(?:auto|scroll)$/;

/** The text a `goto(…)` argument names, `${}` standing for each expression; null when not static. */
function staticUrl(node) {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join("${}");
  return null;
}
/** The screens that open on "this month" when the URL names none. */
const MONTH_SCREENS_RE = /^(?:\$\{\})?(?:\/(?:en|ar|\$\{\}))?\/(?:lateness|penalties)(?:[?#]|$)/;
/** Today's date read straight into a URL. */
const NOW_CALLS = new Set(["currentMonth", "todayIso", "monthOf", "schoolDay"]);

const localPlugin = {
  meta: { name: "local" },
  rules: {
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
        const classes = classStringVisitors(({ node, value }) => {
          for (const token of value.split(/\s+/).filter(Boolean)) {
            const util = baseUtility(token);
            const fixedUtil = physicalFix(util);
            if (fixedUtil) {
              const at = token.lastIndexOf(util);
              const fix = token.slice(0, at) + fixedUtil + token.slice(at + util.length);
              context.report({ node, messageId: "physical", data: { token, fix } });
            }
          }
        });
        // Inline styles too (rules audit I4, 2026-12-05): marginLeft, left, textAlign: 'left'…
        const checkStyle = (obj) => {
          for (const p of obj.properties) {
            if (p.type !== "Property") continue;
            const raw = keyName(p);
            if (!raw) continue;
            const key = camelKey(raw);
            if (PHYSICAL_STYLE[key]) {
              context.report({ node: p.key, messageId: "styleKey", data: { key: raw, fix: PHYSICAL_STYLE[key] } });
            } else if (
              (key === "textAlign" || key === "float" || key === "clear") &&
              p.value.type === "Literal" &&
              (p.value.value === "left" || p.value.value === "right")
            ) {
              const fix = `${raw}: '${p.value.value === "left" ? "start" : "end"}'`;
              context.report({ node: p.value, messageId: "styleValue", data: { key: raw, value: p.value.value, fix } });
            }
            if (p.value.type === "ObjectExpression") checkStyle(p.value);
          }
        };
        const styles = styleObjectVisitors(context, checkStyle);
        return {
          ...classes,
          ...styles,
          JSXAttribute(node) {
            classes.JSXAttribute(node);
            styles.JSXAttribute(node);
          },
        };
      },
    },
    "no-raw-colors": {
      meta: {
        type: "problem",
        docs: { description: "Ban raw colours (hex, colour functions, named colours, the Tailwind palette); use semantic design tokens." },
        messages: {
          hex: "Raw hex colour in '{{token}}'. Use a semantic token class (e.g. bg-primary, text-muted-foreground) or a CSS variable.",
          function: "Raw colour function in '{{token}}'. Use a semantic token class or a CSS variable (var(--primary)).",
          palette: "'{{token}}' uses the raw Tailwind palette. Use a semantic token class (e.g. bg-primary, text-muted-foreground, border-border).",
          style: "Raw colour '{{value}}' in a style object. Use a CSS variable (e.g. var(--primary)) or a token class.",
        },
        schema: [],
      },
      create(context) {
        const classVisitors = classStringVisitors(({ node, value }) => {
          for (const token of value.split(/\s+/).filter(Boolean)) {
            const util = baseUtility(token);
            const raw = rawColorIn(token);
            if (raw) context.report({ node, messageId: raw, data: { token } });
            else if (PALETTE_RE.test(util)) context.report({ node, messageId: "palette", data: { token } });
          }
        });
        const checkStyleObject = (obj) => {
          for (const p of obj.properties) {
            if (p.type !== "Property") continue;
            const key = keyName(p);
            const named = key !== null && COLOR_STYLE_KEY.test(camelKey(key));
            for (const f of collectStrings(p.value)) {
              if (rawColorIn(f.value, { named })) context.report({ node: f.node, messageId: "style", data: { value: f.value } });
            }
            if (p.value.type === "ObjectExpression") checkStyleObject(p.value);
          }
        };
        const styles = styleObjectVisitors(context, checkStyleObject);
        return {
          ...classVisitors,
          ...styles,
          JSXAttribute(node) {
            classVisitors.JSXAttribute(node);
            styles.JSXAttribute(node);
          },
        };
      },
    },
    "no-raw-svg-colors": {
      meta: {
        type: "problem",
        docs: { description: "Ban raw colours in SVG / element colour attributes (fill, stroke, stopColor, color…)." },
        messages: {
          attr: "Raw colour {{name}}=\"{{value}}\". Use currentColor with a token class, or a CSS variable (var(--primary)).",
        },
        schema: [],
      },
      create(context) {
        return {
          // <path fill="#1a7f6e" />, <stop stopColor="rgb(…)" />, color="red"
          JSXAttribute(node) {
            if (node.name.type !== "JSXIdentifier" || !COLOR_ATTRS.has(node.name.name) || !node.value) return;
            for (const f of collectStrings(node.value)) {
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
        docs: { description: "Light theme only (CLAUDE.md): no dark: variants." },
        messages: { dark: "'{{token}}' is a dark-theme variant. The app is light theme only (CLAUDE.md → Design): drop it." },
        schema: [],
      },
      create(context) {
        return classStringVisitors(({ node, value }) => {
          for (const token of value.split(/\s+/).filter(Boolean)) {
            const variants = token.slice(0, token.length - baseUtility(token).length).split(":");
            if (variants.includes("dark")) context.report({ node, messageId: "dark", data: { token } });
          }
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
        return classUnitVisitors((node, fragments) => {
          const tokens = tokensOf(fragments);
          if (tokens.includes("scrollbar-clean")) return;
          const scrolling = tokens.find((t) => SCROLLING_RE.test(baseUtility(t)));
          if (scrolling) context.report({ node, messageId: "missing", data: { token: scrolling } });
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
        return {
          Property(node) {
            const key = keyName(node);
            if (key === "hour12" && node.value.type === "Literal" && node.value.value === false) report(node, "'hour12: false'");
            if (key === "hourCycle" && node.value.type === "Literal" && /^h2[34]$/.test(String(node.value.value))) {
              report(node, `'hourCycle: ${node.value.value}'`);
            }
          },
          Literal(node) {
            if (typeof node.value === "string" && /^H{1,2}:mm/.test(node.value)) report(node, `The pattern '${node.value}'`);
          },
          CallExpression(node) {
            if (calleeName(node.callee) === "toLocaleTimeString") report(node, "toLocaleTimeString()");
          },
        };
      },
    },
    "no-raw-table": {
      meta: {
        type: "problem",
        docs: { description: "Tables go through DataTable (docs/CONVENTIONS.md → Review 7)." },
        messages: {
          table: "A hand-written <table>. Lists go through DataTable (@/shared/components/data-table); a print or document view says why on the line above.",
        },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (node.name.type === "JSXIdentifier" && node.name.name === "table") context.report({ node, messageId: "table" });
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
            "A hand-made search box. Use SearchInput (@/shared/components/form/filter-controls) for a list, or PickerSearch (@/shared/components/ui/picker-search) inside a picker.",
        },
        schema: [],
      },
      create(context) {
        return {
          JSXOpeningElement(node) {
            if (node.name.type !== "JSXIdentifier" || !["input", "Input"].includes(node.name.name)) return;
            const searchy = node.attributes.some(
              (a) =>
                a.type === "JSXAttribute" &&
                a.value?.type === "Literal" &&
                ((a.name.name === "type" && a.value.value === "search") || (a.name.name === "role" && a.value.value === "searchbox")),
            );
            if (searchy) context.report({ node, messageId: "search" });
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
            "This opens {{screen}} on this month, which is empty on the 1st. Pass ?month= from data (support/penalties penaltiesListPath, a run's month, the record you created).",
          now: "{{what}} reads today straight into the URL. Take the month from data (the API, the record you created) and name it in a variable.",
        },
        schema: [],
      },
      create(context) {
        const reportNow = (root) => {
          const walk = (n) => {
            if (!n || typeof n.type !== "string") return;
            if (n.type === "CallExpression" && NOW_CALLS.has(calleeName(n.callee) ?? "")) {
              const arg = n.arguments[0];
              const fromNow = n.arguments.length === 0 || (arg?.type === "NewExpression" && arg.arguments.length === 0);
              if (fromNow) context.report({ node: n, messageId: "now", data: { what: context.sourceCode.getText(n) } });
            }
            if (n.type === "NewExpression" && n.callee.type === "Identifier" && n.callee.name === "Date" && n.arguments.length === 0) {
              context.report({ node: n, messageId: "now", data: { what: "new Date()" } });
            }
            for (const [k, v] of Object.entries(n)) {
              if (k === "parent") continue;
              if (Array.isArray(v)) v.forEach(walk);
              else if (v && typeof v === "object") walk(v);
            }
          };
          walk(root);
        };
        return {
          CallExpression(node) {
            if (calleeName(node.callee) !== "goto" || node.callee.type !== "MemberExpression" || !node.arguments[0]) return;
            const arg = node.arguments[0];
            reportNow(arg);
            const url = staticUrl(arg);
            if (url && MONTH_SCREENS_RE.test(url) && !/[?&](?:month|penalty)=/.test(url)) {
              context.report({ node: arg, messageId: "noMonth", data: { screen: url.split("?")[0] } });
            }
          },
        };
      },
    },
    "require-disable-reason": {
      meta: {
        type: "problem",
        docs: { description: "Every eslint-disable comment says why: `// eslint-disable-next-line rule -- reason`." },
        messages: { bare: "This eslint-disable has no reason. Add one after ' -- ' (e.g. `// eslint-disable-next-line rule -- why`)." },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const text = comment.value.trim();
              if (/^eslint-disable(?:-next-line|-line)?(?:\s|$)/.test(text) && !/\s--\s*\S/.test(text)) {
                context.report({ loc: comment.loc, messageId: "bare" });
              }
            }
          },
        };
      },
    },
  },
};

// Rule 3 — no hard-coded user-facing text (rules audit I2, 2026-12-05). `jsx-only` checks every
// string inside JSX, not only the text between tags; attributes are checked only when listed here.
const I18N_ATTRIBUTES = [
  "placeholder", "title", "alt", "label", "aria-label", "aria-description", "aria-valuetext",
  "aria-roledescription", "aria-placeholder", "[a-z]+Label", "description", "heading", "message",
  "hint", "emptyText", "noMatchesText", "tooltip", "caption", "subtitle",
];
const I18N_LITERAL_OPTIONS = {
  mode: "jsx-only",
  "jsx-attributes": { include: I18N_ATTRIBUTES },
  // <style> holds CSS, not words.
  "jsx-components": { exclude: ["Trans", "style"] },
  callees: {
    exclude: [
      // the plugin's defaults
      "i18n(ext)?", "t", "require", "addEventListener", "removeEventListener", "postMessage",
      "getElementById", "dispatch", "commit", "includes", "indexOf", "endsWith", "startsWith",
      // class strings, permission keys, element ids and test ids, and the translators that take a key
      "cn", "clsx", "cva", "twMerge", "can", "canAny", "replace", "id", "tb", "copy", "note", "row",
      "bar", "careers", "shell", "fieldset", "section",
    ],
  },
  // input props passed as objects (`{ type: 'email', autoComplete: 'email' }`) are not words
  "object-properties": {
    exclude: ["[A-Z_-]+", "rel", "target", "type", "inputMode", "autoComplete", "dir", "data-testid"],
  },
};

// Rule 6 — native controls (outside src/shared/components/ui/)
const NATIVE_INPUT_TYPES = {
  checkbox: "<Checkbox> (@/shared/components/ui/checkbox)",
  radio: "<RadioGroup>/<RadioGroupItem> (@/shared/components/ui/radio-group)",
  date: "<DatePicker> built on <Calendar> + <Popover> (@/shared/components/ui/calendar)",
  "datetime-local": "<DatePicker> + time field built on <Calendar> (@/shared/components/ui/calendar)",
  time: "a time picker built on shadcn <Input>/<Select> (@/shared/components/ui)",
  file: "a file-upload component built on shadcn <Button>/<Input> (@/shared/components/ui)",
  range: "<Slider> (@/shared/components/ui/slider)",
  color: "a colour picker built on shadcn <Popover> (@/shared/components/ui/popover)",
};
const nativeControlSelectors = [
  {
    selector: "JSXOpeningElement[name.name='select']",
    message: "Native <select> is banned. Use shadcn <Select> (@/shared/components/ui/select).",
  },
  {
    selector: "JSXOpeningElement[name.name='progress']",
    message: "Native <progress> is banned. Use shadcn <Progress> (@/shared/components/ui/progress).",
  },
  {
    selector: "JSXOpeningElement[name.name='details']",
    message: "Native <details> is banned. Use shadcn <Collapsible> or <Accordion> (@/shared/components/ui/collapsible).",
  },
  ...Object.entries(NATIVE_INPUT_TYPES).map(([type, replacement]) => ({
    selector: `JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='type'][value.value='${type}']`,
    message: `Native <input type="${type}"> is banned. Use shadcn ${replacement}.`,
  })),
];

export default defineConfig([
  globalIgnores([".next/**", "out/**", "build/**", "node_modules/**", "next-env.d.ts", "coverage/**"]),

  // 1. Next.js core-web-vitals + typescript (native flat configs in eslint-config-next >= 16)
  ...nextVitals,
  ...nextTs,

  // 2. typescript-eslint with type information — only the listed type-aware rules
  {
    files: TS,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
    },
  },

  // 3. No hard-coded user-facing text in JSX (app/ + src/, not tests/config): the text between
  //    tags, any string inside a JSX expression, and the attributes people read or hear
  //    (I18N_ATTRIBUTES — placeholder, aria-label, title, alt, label props…). Toast text is
  //    covered by the toast rule (toasts come from handleResponse, which takes translated text).
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS],
    plugins: { i18next },
    rules: { "i18next/no-literal-string": ["error", I18N_LITERAL_OPTIONS] },
  },

  // 4. Physical direction (class strings and inline styles; everywhere in app/ + src/, including
  //    the UI kit). CSS files: src/test/design-rules.guard.test.ts.
  // 5. Raw colours (hex, colour functions, named colours, the palette, SVG colour attributes) —
  //    the UI kit too: it has none, so it needs no exemption (rules audit U1, 2026-12-05).
  {
    files: SOURCE,
    plugins: { local: localPlugin },
    rules: {
      "local/no-physical-direction": "error",
      "local/no-raw-colors": "error",
      "local/no-raw-svg-colors": "error",
    },
  },
  // Illustration art keeps its fixed colours in its SVG attributes (its class strings and styles
  // are still checked). Each file in ILLUSTRATIONS says why.
  ...(ILLUSTRATIONS.length ? [{ files: ILLUSTRATIONS.map((i) => i.file), rules: { "local/no-raw-svg-colors": "off" } }] : []),

  // 6. Native form controls (outside src/shared/components/ui/)
  {
    files: SOURCE,
    ignores: UI_KIT,
    rules: { "no-restricted-syntax": ["error", ...nativeControlSelectors] },
  },

  // 7. fetch() only in the API layer (src/lib/)
  {
    files: SOURCE,
    ignores: API_LAYER,
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
      ],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
        { object: "globalThis", property: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
        { object: "self", property: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
      ],
    },
  },

  // 8. Module boundaries (docs/ARCHITECTURE.md → Frontend rules): src/modules/<a> imports
  //    src/modules/<b> only through its index.ts; core/ and shared/ never import modules/.
  //    The last matching policy decides.
  {
    files: ["src/**/*.{ts,tsx,js,jsx}"],
    plugins: { boundaries },
    settings: {
      "import/resolver": {
        typescript: { alwaysTryTypes: true, project: "./tsconfig.json" },
      },
      "boundaries/elements": [
        { type: "module", pattern: "src/modules/*", capture: ["moduleName"] },
        { type: "core", pattern: "src/core/*" },
        { type: "core", pattern: "src/core" },
        { type: "shared", pattern: "src/shared/*" },
        { type: "shared", pattern: "src/shared" },
      ],
      "boundaries/files": [{ category: "front-door", pattern: "src/modules/*/index.{ts,tsx}" }],
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "allow",
          policies: [
            {
              from: { element: { type: "module" } },
              disallow: {
                to: {
                  element: {
                    type: "module",
                    captured: { moduleName: "!{{ from.element.captured.moduleName }}" },
                  },
                },
              },
              message:
                "Module '{{from.element.captured.moduleName}}' may import module '{{to.element.captured.moduleName}}' only through its index.ts. Move shared code to src/shared, or compose modules in app/.",
            },
            {
              from: { element: { type: "module" } },
              allow: { to: { element: { type: "module" }, file: { categories: "front-door" } } },
            },
            {
              from: { element: { types: ["core", "shared"] } },
              disallow: { to: { element: { type: "module" } } },
              message: "src/core and src/shared must never import src/modules.",
            },
          ],
        },
      ],
    },
  },

  // 10. Frontend rule guards (rules audit, 2026-12-05). Each is named in docs/CONVENTIONS.md →
  //     Frontend rules, next to its rule. An exception is an eslint-disable with its reason.
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS],
    plugins: { local: localPlugin },
    rules: {
      // U2 light theme only
      "local/no-dark-variant": "error",
      // U13 every scroll container is scrollbar-clean
      "local/scrollbar-clean": "error",
    },
  },
  // U27 12-hour times, through the shared formatter
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS, "src/shared/lib/format.ts"],
    plugins: { local: localPlugin },
    rules: { "local/no-24-hour-time": "error" },
  },
  // U5 tables through DataTable
  {
    files: SOURCE,
    ignores: [...TESTS, "src/shared/components/data-table/**"],
    plugins: { local: localPlugin },
    rules: { "local/no-raw-table": "error" },
  },
  // U6 search boxes through SearchInput / PickerSearch
  {
    files: SOURCE,
    ignores: [...TESTS, "src/shared/components/form/filter-controls.tsx", "src/shared/components/ui/picker-search.tsx"],
    plugins: { local: localPlugin },
    rules: { "local/no-raw-search-input": "error" },
  },
  // U32 toasts come from handleResponse (callApi's successMessage / errorMessage), not components
  {
    files: SOURCE,
    ignores: [...TESTS, "src/lib/handleResponse.ts", "src/shared/components/ui/toaster.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "sonner",
              importNames: ["toast"],
              message:
                "Components don't call toast.* — handleResponse does. Pass callApi's successMessage / errorMessage (translated).",
            },
          ],
        },
      ],
    },
  },
  // U11 smoke specs open a fixed month with data, never "this month"
  {
    files: ["e2e/**/*.ts"],
    plugins: { local: localPlugin },
    rules: { "local/e2e-explicit-month": "error" },
  },
  // P21 every eslint-disable says why
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { local: localPlugin },
    rules: { "local/require-disable-reason": "error" },
  },

  // 9. Prettier last — turns off stylistic rules that conflict with Prettier
  prettier,
]);
