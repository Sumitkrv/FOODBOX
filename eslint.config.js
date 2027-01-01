import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";

// ESLint core does not treat <Component /> as a use of the Component binding,
// which reported every imported component as unused.
const jsxUses = {
  rules: {
    "mark-used": {
      create(context) {
        return {
          JSXOpeningElement({ name }) {
            let node = name;
            while (node.type === "JSXMemberExpression") node = node.object;
            if (node.type === "JSXIdentifier") context.sourceCode.markVariableAsUsed(node.name, node);
          },
        };
      },
    },
  },
};

const unusedVars = { ignoreRestSiblings: true };

export default [
  { ignores: ["dist", "**/node_modules", "test-results", "playwright-report"] },
  {
    files: ["src/**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      globals: { ...globals.browser },
      parserOptions: {
        ecmaFeatures: { jsx: true },
        sourceType: "module",
      },
    },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh, jsx: jsxUses },
    rules: {
      ...js.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      "no-unused-vars": ["error", unusedVars],
      "jsx/mark-used": "error",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    files: ["tests/**/*.js", "*.config.js", "server/**/*.js"],
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.node, ...globals.browser } },
    rules: { ...js.configs.recommended.rules, "no-unused-vars": ["error", { ...unusedVars, args: "none" }] },
  },
];
