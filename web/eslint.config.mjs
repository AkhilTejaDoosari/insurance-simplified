import { FlatCompat } from "@eslint/eslintrc";

// eslint-config-next 15 is an eslintrc-style config: ESLint 9's flat config loads it
// through FlatCompat (Next.js 15 docs, "ESLint" config reference). Spreading the
// eslintrc object directly made `next lint` and `next build` fail to load ESLint.
const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

const config = [
  ...compat.extends("next"),
  {
    ignores: [
      "node_modules/",
      ".next/",
      "out/",
      "dist/",
      "build/",
      "coverage/",
      "test-results/",
      "playwright-report/",
    ],
  },
];

export default config;
