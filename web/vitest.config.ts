import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, ".") },
  },
  test: {
    include: [
      "tests/unit/**/*.test.ts",
      "tests/unit/**/*.test.tsx",
      "tests/contract/**/*.test.ts",
      "tests/integration/**/*.test.ts",
      "tests/ops/**/*.test.ts",
    ],
    environment: "node",
    // spend budget + in-memory counter store for tests (the spend guard has no test branch)
    setupFiles: ["tests/setup/spend-guard.ts"],
  },
});
