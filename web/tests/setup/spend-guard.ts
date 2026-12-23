// Vitest setup file (vitest.config.ts `setupFiles`), TESTS ONLY. The daily spend cap
// (app/lib/ops/spend-cap.ts) has no test branch: every paid call path reserves its cost
// in every environment. The provider tests mock fetch and are not spend tests, so each
// test file starts with a spend budget configured and an in-memory counter store:
//
//   - OPS_DAILY_SPEND_CAP_USD, OPS_MONTHLY_SPEND_CAP_USD and the LLM per-call estimate (only when the
//     environment does not set them already),
//   - resolveCounterStore() answers an in-memory store unless OPS_COUNTER_STORE is set
//     (then the real store is used, e.g. the PostgREST store over a faked fetch).
//
// Spend tests (tests/ops/spend-cap.test.ts) delete these variables to prove "no cap ->
// refused", or pass `env` / `store` explicitly.
import { vi } from "vitest";

vi.mock("@/app/lib/ops/counter-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/lib/ops/counter-store")>();
  // Inline (not tests/ops/memory-counter-store.ts): that file imports this very module,
  // and importing it from inside the mock factory would wait on itself.
  const values = new Map<string, { value: number; expiresAt: number }>();
  const live = (key: string) => {
    const row = values.get(key);
    return row && row.expiresAt > Date.now() ? row : undefined;
  };
  const memory: import("@/app/lib/ops/counter-store").CounterStore = {
    async hit(key, amount, limit, ttlSeconds) {
      actual.assertCounterArgs(key, amount, limit, ttlSeconds);
      const row = live(key);
      const current = row?.value ?? 0;
      if (current + amount > limit) return { allowed: false, value: current };
      values.set(key, { value: current + amount, expiresAt: row?.expiresAt ?? Date.now() + ttlSeconds * 1000 });
      return { allowed: true, value: current + amount };
    },
    async read(key) {
      if (!actual.isCounterKey(key)) throw new RangeError("invalid counter key");
      return live(key)?.value ?? 0;
    },
  };
  return {
    ...actual,
    resolveCounterStore: (env: Record<string, string | undefined> = process.env) =>
      (env.OPS_COUNTER_STORE ?? "").trim() ? actual.resolveCounterStore(env) : memory,
  };
});

process.env.OPS_DAILY_SPEND_CAP_USD ??= "1000";
process.env.OPS_MONTHLY_SPEND_CAP_USD ??= "1000";
process.env.OPS_COST_LLM_CALL_USD ??= "0";
