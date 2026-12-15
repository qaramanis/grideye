// Shared ESLint flat config for the TypeScript apps and packages (worker, packages/*).
// apps/web has its own config (eslint-config-next). ESLint 10 uses the config file
// nearest to each linted file, so the two configs do not mix.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
  globalIgnores([
    "**/dist/**",
    "**/.turbo/**",
    "**/coverage/**",
    "apps/web/**",
    "apps/engine/**",
    // Generated from the engine's OpenAPI file (`pnpm gen:engine`).
    "packages/engine-client/src/schema.d.ts",
  ]),
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
]);
