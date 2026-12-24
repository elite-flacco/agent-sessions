import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import frontendRules from "./eslint/frontend-rules/eslint-config.mjs";

const QUERIES_IMPORT =
  /(?:^@\/lib\/queries(?:\.ts)?$|(?:^|\/)lib\/queries(?:\.ts)?$|^\.\/queries(?:\.ts)?$)/;

function isUseClientFile(sourceCode) {
  for (const statement of sourceCode.ast.body) {
    if (statement.type !== "ExpressionStatement") break;
    if (
      statement.expression.type === "Literal" &&
      statement.expression.value === "use client"
    ) {
      return true;
    }
    if (statement.directive === "use client") return true;
  }
  return false;
}

function isQueriesSpecifier(value) {
  return typeof value === "string" && QUERIES_IMPORT.test(value);
}

const clientQueriesTypeOnly = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      typeOnly: "Client components may import only types from queries.ts.",
    },
  },
  create(context) {
    if (!isUseClientFile(context.sourceCode)) return {};

    const reportIfValueImport = (node) => {
      if (!isQueriesSpecifier(node.source?.value)) return;
      if (node.importKind === "type" || node.exportKind === "type") return;
      const specifiers = node.specifiers ?? [];
      const hasValueSpecifier =
        specifiers.length === 0 ||
        specifiers.some((specifier) => {
          if (specifier.type === "ImportSpecifier") {
            return specifier.importKind !== "type";
          }
          if (specifier.type === "ExportSpecifier") {
            return specifier.exportKind !== "type";
          }
          return true;
        });
      if (hasValueSpecifier) {
        context.report({ node, messageId: "typeOnly" });
      }
    };

    return {
      ImportDeclaration: reportIfValueImport,
      ExportNamedDeclaration: reportIfValueImport,
      ExportAllDeclaration: reportIfValueImport,
    };
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...frontendRules({ files: ["src/{app,components}/**/*.{ts,tsx}"] }),
  {
    name: "agentarium/conventions",
    files: ["**/*.{ts,tsx,js,mjs}"],
    plugins: {
      agentarium: {
        rules: { "client-queries-type-only": clientQueriesTypeOnly },
      },
    },
    rules: {
      "agentarium/client-queries-type-only": "error",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: String.raw`\.module\.css$`,
              message:
                "Component CSS belongs in src/app/globals.css, not *.module.css files.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Nested git worktrees used by concurrent agents lint in their own copy.
    ".worktrees/**",
  ]),
]);

export default eslintConfig;
