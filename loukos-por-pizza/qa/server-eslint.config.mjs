import js from "@eslint/js";
import ts from "typescript-eslint";
import globals from "globals";
export default ts.config(
  { ignores: ["**/node_modules/**", "**/dist/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  { files: ["server/src/**/*.ts"], languageOptions: { globals: globals.node } },
);
