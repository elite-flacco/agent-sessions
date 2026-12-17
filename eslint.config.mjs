import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import frontendRules from "./eslint/frontend-rules/eslint-config.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...frontendRules({ files: ["src/{app,components}/**/*.{ts,tsx}"] }),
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
