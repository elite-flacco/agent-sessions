/**
 * ESLint flat-config starter for frontend-rules. No external plugins required.
 *
 * Install into a project:
 *   1. Copy this file and patterns.mjs into `eslint/frontend-rules/`.
 *   2. In eslint.config.mjs:
 *        import frontendRules from './eslint/frontend-rules/eslint-config.mjs';
 *        export default [...existingConfig, ...frontendRules()];
 *
 * The project's existing config must already parse TSX (eslint-config-next or
 * typescript-eslint). ESLint keeps only the last `no-restricted-syntax` setting,
 * so pass any existing entries through `extraRestrictedSyntax`.
 *
 * The button pairing
 * check only sees single string className values; check-frontend-rules.mjs also
 * checks cn()/clsx() calls and the TypeScript rule.
 */

import {
  BTN_RULE,
  CLASS_CALLEES,
  CONTEXT_RULES,
  RADIUS_RULE,
  REDUNDANT_BASE,
  STYLE_RULE,
  TOKEN_RULES,
  ruleSettings,
  SYNTAX_RULES,
  inStringSource,
  wordSource,
} from "./patterns.mjs";

const CLASS_CONTEXT = [
  "JSXAttribute[name.name='className']",
  `CallExpression[callee.name=/^(?:${CLASS_CALLEES.join("|")})$/]`,
];

/** Selectors for string literals and template chunks whose text matches `source`. */
function stringSelectors(source, scopes = [""]) {
  return scopes.flatMap((scope) => {
    const prefix = scope ? `${scope} ` : "";
    return [
      `${prefix}Literal[value=/${source}/]`,
      `${prefix}TemplateElement[value.raw=/${source}/]`,
    ];
  });
}

function entries(rule, selectors, message = rule.message) {
  return selectors.map((selector) => ({
    id: rule.id,
    selector,
    message: `[frontend-rules] ${message}`,
  }));
}

function syntaxEntries() {
  const out = [];

  for (const rule of TOKEN_RULES) {
    out.push(...entries(rule, stringSelectors(inStringSource(rule))));
  }
  for (const rule of CONTEXT_RULES) {
    out.push(
      ...entries(rule, stringSelectors(inStringSource(rule), CLASS_CONTEXT)),
    );
  }
  const variant = String.raw`(?:^|\s)!?${BTN_RULE.variant}`;
  const base = wordSource(BTN_RULE.base);
  out.push(
    ...entries(BTN_RULE, [
      `JSXAttribute[name.name='className'] > Literal[value=/${variant}/]:not([value=/${base}/])`,
    ]),
  );
  for (const [el, cls] of Object.entries(REDUNDANT_BASE.elements)) {
    const scope = `JSXOpeningElement[name.name='${el}'] > JSXAttribute[name.name='className']`;
    out.push(
      ...entries(
        REDUNDANT_BASE,
        stringSelectors(wordSource(cls), [scope]),
        REDUNDANT_BASE.message(el, cls),
      ),
    );
  }
  return out;
}

const selectors = syntaxEntries();

export function restrictedSyntax(options = {}) {
  const levels = ruleSettings(options);
  return selectors
    .filter(({ id }) => levels[id] === "error")
    .map(({ selector, message }) => ({ selector, message }));
}

const geometry = new Set([
  "width",
  "height",
  "left",
  "right",
  "top",
  "bottom",
  "flexGrow",
  "flexBasis",
]);

// Only accept recognizable geometry. An opaque call can hide a quantizer.
function valueKind(node, context, depth = 0) {
  if (!node || depth > 16) return "review";
  const kind = (child) => valueKind(child, context, depth + 1);
  const combine = (nodes) => {
    const kinds = nodes.map(kind);
    if (kinds.includes("review")) return "review";
    return kinds.includes("runtime") ? "runtime" : "static";
  };
  switch (node.type) {
    case "Literal":
      return "static";
    case "Identifier": {
      for (
        let scope = context.sourceCode.getScope(node);
        scope;
        scope = scope.upper
      ) {
        const variable = scope.set.get(node.name);
        if (!variable) continue;
        const def = variable.defs[0];
        if (def?.type === "Variable" && def.node.id.type === "Identifier") {
          return def.parent.kind === "const" ? kind(def.node.init) : "review";
        }
        break;
      }
      return "runtime";
    }
    case "MemberExpression":
      return node.computed ? "review" : kind(node.object);
    case "TSAsExpression":
    case "TSNonNullExpression":
      return kind(node.expression);
    case "TemplateLiteral":
      if (node.expressions.every((expr) => kind(expr) === "static"))
        return "static";
      if (
        node.expressions.length !== 1 ||
        node.quasis[0].value.raw ||
        !["%", "px", "rem", "vh", "vw", ""].includes(node.quasis[1].value.raw)
      )
        return "review";
      return kind(node.expressions[0]);
    case "BinaryExpression":
      return ["+", "-", "*", "/"].includes(node.operator)
        ? combine([node.left, node.right])
        : "review";
    case "ConditionalExpression":
      return combine([node.consequent, node.alternate]);
    case "CallExpression":
      if (
        node.callee.type === "MemberExpression" &&
        node.callee.object.name === "Math" &&
        !node.callee.computed &&
        ["min", "max"].includes(node.callee.property.name)
      ) {
        return combine(node.arguments);
      }
      return "review";
    default:
      return "review";
  }
}

function styleIssue(node, context) {
  if (node?.type === "ConditionalExpression") {
    return (
      styleIssue(node.consequent, context) ||
      styleIssue(node.alternate, context)
    );
  }
  if (node?.type !== "ObjectExpression" || !node.properties.length)
    return "review";
  let issue;
  for (const prop of node.properties) {
    if (prop.type !== "Property" || prop.computed) {
      issue = "review";
      continue;
    }
    const kind = valueKind(prop.value, context);
    if (kind === "static") return "static";
    if (kind !== "runtime" || !geometry.has(prop.key.name ?? prop.key.value))
      issue = "review";
  }
  return issue;
}

const inlineStyleRule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      static:
        "[frontend-rules] Use classes for static styles and finite choices.",
      review:
        "[frontend-rules] Review this style. Trace opaque values and keep design properties in classes.",
    },
  },
  create(context) {
    return {
      "JSXAttribute[name.name='style']"(node) {
        const messageId = styleIssue(node.value?.expression, context);
        if (messageId) context.report({ node, messageId });
      },
    };
  },
};

// Keep existing no-restricted-syntax diagnostics and suppressions for errors.
// ESLint requires a separate rule for selectors configured as warnings.
function selectorRule(entries) {
  return {
    meta: { type: "suggestion", schema: [] },
    create(context) {
      return Object.fromEntries(
        entries.map(({ selector, message }) => [
          selector,
          (node) => context.report({ node, message }),
        ]),
      );
    },
  };
}

const warningRules = Object.fromEntries(
  SYNTAX_RULES.map(({ id }) => [
    id,
    selectorRule(selectors.filter((entry) => entry.id === id)),
  ]),
);
const frontendPlugin = {
  rules: {
    ...warningRules,
    "no-static-inline-style": inlineStyleRule,
    radius: selectorRule(
      entries(
        RADIUS_RULE,
        stringSelectors(inStringSource(RADIUS_RULE), CLASS_CONTEXT),
      ),
    ),
  },
};

// Existing flat configs can also register these two checks separately.
function pluginConfig(files, id, level) {
  return {
    name: id,
    files,
    plugins: { "frontend-rules": frontendPlugin },
    rules: { [id]: level },
  };
}

export function inlineStyleChecks(files, level = "error") {
  return pluginConfig(files, STYLE_RULE.eslintId, level);
}

export function radiusWarnings(files, level = RADIUS_RULE.severity) {
  return pluginConfig(files, "frontend-rules/radius", level);
}

export function pluginChecks(files, options = {}) {
  const levels = ruleSettings(options);
  return [
    inlineStyleChecks(files, levels[STYLE_RULE.id]),
    radiusWarnings(files, levels.radius),
    ...Object.keys(warningRules)
      .filter((id) => levels[id] === "warn")
      .map((id) => pluginConfig(files, `frontend-rules/${id}`, "warn")),
  ];
}

export default function frontendRules({
  files = ["**/*.{js,jsx,ts,tsx,mjs,cjs}"],
  extraRestrictedSyntax = [],
  ...options
} = {}) {
  const restrictions = [...extraRestrictedSyntax, ...restrictedSyntax(options)];
  const configs = [];
  if (restrictions.length) {
    configs.push({
      name: "frontend-rules",
      files,
      rules: { "no-restricted-syntax": ["error", ...restrictions] },
    });
  }
  return [...configs, ...pluginChecks(files, options)];
}
