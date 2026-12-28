import { defineConfig } from "vite-plus";

const ignorePatterns = [
  "dist/**",
  "dist-electron/**",
  "node_modules/**",
  "*.tsbuildinfo",
  "apps/mobile/android/**",
  "apps/mobile/ios/**",
];

export default defineConfig({
  staged: {
    // Format first so lint checks the formatted result.
    "*": ["vp fmt --no-error-on-unmatched-pattern", "vp lint --no-error-on-unmatched-pattern"],
  },
  fmt: {
    // Keep pre-existing design/research docs out of auto-formatting churn.
    ignorePatterns: [...ignorePatterns, "bun.lock", "docs/**"],
    sortPackageJson: {},
  },
  test: {
    retry: 0,
    allowOnly: !process.env.CI,
    include: [
      "packages/*/src/**/*.test.{ts,tsx}",
      "apps/desktop/src/**/*.test.{ts,tsx}",
      "apps/mobile/src/**/*.test.{ts,tsx}",
      "apps/web/src/**/*.test.{ts,tsx}",
    ],
    exclude: ["node_modules/**", "dist/**", "dist-electron/**", "apps/sync-server/**"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      reportsDirectory: "coverage",
      include: [
        "packages/*/src/**/*.{ts,tsx}",
        "apps/desktop/src/**/*.{ts,tsx}",
        "apps/mobile/src/**/*.{ts,tsx}",
        "apps/web/src/**/*.{ts,tsx}",
      ],
      exclude: [
        "**/*.test.{ts,tsx}",
        "**/*.spec.{ts,tsx}",
        "**/index.ts",
        "apps/desktop/src/electron-main.ts",
        "apps/desktop/src/electron-preload.ts",
        "apps/desktop/src/renderer.tsx",
        "apps/mobile/src/main.tsx",
        "apps/web/src/main.tsx",
      ],
    },
  },
  lint: {
    ignorePatterns,
    plugins: ["eslint", "oxc", "react", "unicorn", "typescript"],
    jsPlugins: ["./oxlint-plugin-razorbill/index.ts"],
    // Zero-warning policy: every rule is either an error or off.
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      "razorbill/require-suppression-reason": "error",
      "oxc/no-accumulating-spread": "error",
      "eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "eslint/no-unsafe-optional-chaining": "error",
      "eslint/no-unneeded-ternary": "error",
      "eslint/no-new": "error",
      "eslint/no-empty-pattern": "error",
      "eslint/no-shadow": "off",
      "eslint/no-await-in-loop": "off",
      "eslint/no-underscore-dangle": "off",
      "typescript/no-extraneous-class": "error",
      "unicorn/no-useless-spread": "error",
      "unicorn/no-useless-fallback-in-spread": "error",
      "unicorn/require-module-specifiers": "error",
      "unicorn/prefer-add-event-listener": "off",
      "unicorn/prefer-string-starts-ends-with": "off",
      "unicorn/prefer-set-has": "off",
      "unicorn/prefer-array-find": "off",
      "unicorn/no-new-array": "off",
      "unicorn/no-array-reverse": "off",
      "unicorn/no-array-sort": "off",
      "unicorn/consistent-function-scoping": "off",
      "oxc/no-map-spread": "off",
      "react-in-jsx-scope": "off",
      "react/purity": "error",
      "react/refs": "error",
      "react/exhaustive-effect-dependencies": "error",
      "react/set-state-in-effect": "error",
      "react/immutability": "error",
      "react/no-array-index-key": "error",
      "react/no-unstable-nested-components": "error",
      "react/static-components": "error",
      "react/capitalized-calls": "error",
    },
    overrides: [
      {
        files: ["packages/core/src/**/*.{ts,tsx}", "packages/protocol/src/**/*.{ts,tsx}"],
        excludeFiles: ["**/*.{test,spec}.{ts,tsx}"],
        rules: {
          "razorbill/enforce-package-boundaries": "error",
        },
      },
      {
        files: ["packages/ui/src/**/*.{ts,tsx}", "packages/editor/src/**/*.{ts,tsx}"],
        excludeFiles: ["**/*.{test,spec}.{ts,tsx}"],
        rules: {
          "razorbill/no-unreasoned-state-sync": "error",
        },
      },
      {
        files: ["**/*.{test,spec}.{ts,tsx}"],
        rules: {
          "razorbill/no-real-time-wait-in-tests": "error",
          "razorbill/no-test-timeout-or-unreasoned-skip": "error",
        },
      },
    ],
    options: {
      reportUnusedDisableDirectives: "error",
      typeAware: true,
      typeCheck: true,
    },
  },
});
