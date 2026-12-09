import babelParser from "@babel/eslint-parser";
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

// typescript-eslint does not support TypeScript 7 yet, so TS/TSX is parsed with
// @babel/eslint-parser (typescript + jsx syntax plugins). Type checking is `npm run typecheck`.
export default [
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfig: false,
        sourceType: "module",
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ["typescript", "jsx"] },
        },
      },
      globals: { ...globals.browser },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // eslint-plugin-react-hooks v7 "recommended" includes the React Compiler rules
      ...reactHooks.configs.flat.recommended.rules,
      // TS types confuse the core scope rules; tsc (noUnused*) covers these
      "no-undef": "off",
      "no-unused-vars": "off",
      "no-redeclare": "off",
    },
  },
  {
    files: ["*.config.{js,ts}"],
    languageOptions: { globals: { ...globals.node } },
  },
];
