// In-memory CounterStore: TESTS ONLY (production counters are durable, see
// app/lib/ops/counter-store.ts). Same contract as ops_counter_hit in
// db/migrations/0009_ops_counters.sql: add only if the result stays within the limit.
import { assertCounterArgs, isCounterKey, type CounterHit, type CounterStore } from "@/app/lib/ops/counter-store";

export class MemoryCounterStore implements CounterStore {
  readonly values = new Map<string, { value: number; expiresAt: number }>();
  failNext = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  async hit(key: string, amount: number, limit: number, ttlSeconds: number): Promise<CounterHit> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("memory store failure (test)");
    }
    assertCounterArgs(key, amount, limit, ttlSeconds);
    const row = this.values.get(key);
    const current = row && row.expiresAt > this.now() ? row.value : 0;
    if (current + amount > limit) return { allowed: false, value: current };
    this.values.set(key, {
      value: current + amount,
      expiresAt: row && row.expiresAt > this.now() ? row.expiresAt : this.now() + ttlSeconds * 1000,
    });
    return { allowed: true, value: current + amount };
  }

  async read(key: string): Promise<number> {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("memory store failure (test)");
    }
    if (!isCounterKey(key)) throw new RangeError("invalid counter key");
    const row = this.values.get(key);
    return row && row.expiresAt > this.now() ? row.value : 0;
  }
}
