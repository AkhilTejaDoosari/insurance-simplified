// Ops tests (lane D). The root vitest.config.ts includes tests/{unit,contract,integration}
// only; until tests/ops/** is added there, run these with
//   npx vitest run -c tests/ops/vitest.config.ts
// (CI: .github/workflows/ci.yml, web job).
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "../..") },
  },
  test: {
    root: path.resolve(__dirname, "../.."),
    include: ["tests/ops/**/*.test.ts"],
    environment: "node",
  },
});
