const tseslint = require("typescript-eslint");

module.exports = [
  { ignores: ["apps/api/src/generated/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.cjs"],
    languageOptions: {
      globals: {
        module: "readonly",
        require: "readonly",
        __dirname: "readonly",
        process: "readonly",
      },
    },
    rules: {
      "no-unused-vars": "error",
      "no-undef": "error",
      "@typescript-eslint/no-require-imports": "off",
    },
  },
];
