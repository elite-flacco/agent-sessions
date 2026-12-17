/**
 * Shared rule table for frontend-rules. Imported by check-frontend-rules.mjs
 * and eslint-config.mjs so both enforce the same patterns.
 *
 * Regex sources must not contain a literal "/" (ESLint selector regexes are
 * delimited by "/"), so use \x2F instead.
 */

const PALETTE = [
  "slate",
  "gray",
  "zinc",
  "neutral",
  "stone",
  "mauve",
  "olive",
  "mist",
  "taupe",
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
].join("|");

const COLOR_UTILITIES = [
  "bg",
  "text",
  "border(?:-[xytrblse])?",
  "ring(?:-offset)?",
  "outline",
  "divide",
  "fill",
  "stroke",
  "from",
  "via",
  "to",
  "decoration",
  "accent",
  "caret",
  "placeholder",
  "shadow",
  "inset-shadow",
  "inset-ring",
  "drop-shadow",
].join("|");

/** Optional variant chain (`hover:`, `md:`, `data-[state=open]:`), `!` important, `-` negative. */
const PREFIX = String.raw`(?:\S*:)?!?-?`;

/**
 * Token rules apply to any class string. `src` matches one class token
 * after its variant prefix.
 */
export const TOKEN_RULES = [
  {
    id: "palette-color",
    src: String.raw`(?:${COLOR_UTILITIES})-(?:(?:${PALETTE})-(?:50|[1-9]00|950)|white|black)(?:\x2F\S+)?`,
    message:
      "Default Tailwind palette color. Use a semantic color from the project theme.",
  },
  {
    id: "arbitrary-value",
    src: String.raw`(?:[a-z][a-z0-9-]*-(?:\[\S+\]|\(\S+\))|\[[a-z-]+:\S+\])`,
    message: "Arbitrary value. Add a design token, then use its utility.",
  },
  {
    id: "dark-variant",
    // Matches only the `dark:` variant itself, so PREFIX is not applied.
    raw: String.raw`(?:\S*:)?dark:\S+`,
    message: "dark: variant. Semantic tokens already flip in .dark.",
  },
];

/** Context rules apply only inside className attributes and cn()/clsx()-style calls. */
export const CONTEXT_RULES = [
  {
    id: "bare-rounded",
    src: "rounded",
    message: "Bare `rounded`. Use rounded-sm by default.",
  },
];

export const RADIUS_RULE = {
  id: "radius",
  severity: "warn",
  src: "rounded-(?:md|lg)",
  message:
    "Default to rounded-sm. Reserve rounded-md for cards, panels, dialogs and modals.",
};

export const BTN_RULE = {
  id: "btn-without-base",
  variant: String.raw`btn-[a-z][\w-]*`,
  base: "btn",
  message: "btn-* variant without the `btn` base class.",
};

/** Classes that @layer base already applies to an element. */
export const REDUNDANT_BASE = {
  id: "redundant-base-class",
  elements: { p: "text-sm", span: "text-xs" },
  message: (el, cls) =>
    `<${el}> may inherit the ${cls} size from base styles. Check line height before removing the utility.`,
};

export const STYLE_RULE = {
  id: "inline-style",
  eslintId: "frontend-rules/no-static-inline-style",
  message:
    "Review inline style. Trace possible values and use classes for finite states.",
};

export const CLASS_CALLEES = [
  "cn",
  "clsx",
  "classNames",
  "cva",
  "twMerge",
  "twJoin",
  "tv",
];

const boundaryLeft = String.raw`(?:^|\s)`;
const boundaryRight = String.raw`!?(?=\s|$)`;

/** Regex source that finds a rule's token inside a whitespace-separated class string. */
export function inStringSource(rule) {
  const body = rule.raw ?? `${PREFIX}(?:${rule.src})`;
  return `${boundaryLeft}${body}${boundaryRight}`;
}

/** Regex that matches one whole class token. */
export function tokenRegex(rule) {
  const body = rule.raw ?? `${PREFIX}(?:${rule.src})`;
  return new RegExp(`^${body}!?$`);
}

export function wordSource(word) {
  return `${boundaryLeft}${word}${boundaryRight}`;
}

export const SYNTAX_RULES = [
  ...TOKEN_RULES,
  ...CONTEXT_RULES,
  BTN_RULE,
  REDUNDANT_BASE,
];

export class UsageError extends Error {}

export function ruleSettings({ rules = {}, ...unknown } = {}, extra = []) {
  for (const key of Object.keys(unknown))
    throw new UsageError(`Unknown option: ${key}. Use rules instead.`);
  const settings = Object.fromEntries(
    [...SYNTAX_RULES, STYLE_RULE, RADIUS_RULE, ...extra].map((rule) => [
      rule.id,
      rule.severity ?? "error",
    ]),
  );
  for (const [id, level] of Object.entries(rules)) {
    if (!Object.hasOwn(settings, id))
      throw new UsageError(`Unknown rule: ${id}`);
    if (!["off", "warn", "error"].includes(level))
      throw new UsageError(`Invalid severity for ${id}: ${level}`);
    settings[id] = level;
  }
  return settings;
}
