const tseslint = require("typescript-eslint");

module.exports = [
  {
    ignores: [
      "apps/api/src/generated/**",
      "apps/*/dist/**",
      "apps/mobile/.expo/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    // The domain is given the time; it does not read it.
    files: ["apps/api/src/modules/*/dominio/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          "NewExpression[callee.name='Date'][arguments.length=0]",
          "CallExpression[callee.name='Date']",
          "MemberExpression[object.name='Date'][property.name='now']",
        ].map((selector) => ({
          selector,
          message: "The domain receives the time as an argument.",
        })),
      ],
    },
  },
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
