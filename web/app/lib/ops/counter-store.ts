// Durable counters for rate limits and the daily spend cap (P8, docs/operations.md §4).
//
// Production state is never in process memory, module globals or /tmp (AGENTS.md), so
// every counter lives behind this interface in a durable store. The only production
// implementation is PostgREST over the existing Supabase project, calling the
// `ops_counter_hit` function proposed in infra/proposals/ops-counters.sql. That table is
// NOT in db/migrations/ yet (owner decision): until it is applied and
// OPS_COUNTER_STORE=postgrest is set, resolveCounterStore() returns null and callers
// fail closed (rate limits: 503 "busy" in production; spend cap: no paid call).
//
// Edge-safe: plain fetch, no node: imports (middleware runs on the Edge runtime).
// Keys are opaque (hashed client IP / capability, UTC day); never raw IPs, capabilities,
// filenames or document content.

export interface CounterHit {
  /** True when `amount` was added (the counter stays within `limit`). */
  allowed: boolean;
  /** Counter value after this call (unchanged when refused). */
  value: number;
}

export interface CounterStore {
  /** Atomically add `amount` to `key` only if the result stays <= `limit`.
   *  A new key starts at 0 and is kept at least `ttlSeconds`. */
  hit(key: string, amount: number, limit: number, ttlSeconds: number): Promise<CounterHit>;
  /** Current value; 0 when the key is absent or expired. */
  read(key: string): Promise<number>;
}

export class CounterStoreError extends Error {
  constructor(operation: string, status?: number) {
    // Operation and status only: never the key, URL or response body.
    super(`ops counter store ${operation} failed${status ? ` with status ${status}` : ""}`);
    this.name = "CounterStoreError";
  }
}

export interface PostgrestCounterConfig {
  url: string;
  serviceKey: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Counters in Postgres through PostgREST (proposal: infra/proposals/ops-counters.sql). */
export class PostgrestCounterStore implements CounterStore {
  constructor(
    private readonly config: PostgrestCounterConfig,
    private readonly fetchImpl: FetchLike = (input, init) => fetch(input, init),
  ) {}

  private headers(): Record<string, string> {
    return {
      apikey: this.config.serviceKey,
      authorization: `Bearer ${this.config.serviceKey}`,
      "content-type": "application/json",
    };
  }

  async hit(key: string, amount: number, limit: number, ttlSeconds: number): Promise<CounterHit> {
    assertCounterArgs(key, amount, limit, ttlSeconds);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.config.url}/rest/v1/rpc/ops_counter_hit`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({ p_key: key, p_amount: amount, p_limit: limit, p_ttl_seconds: ttlSeconds }),
      });
    } catch {
      throw new CounterStoreError("hit");
    }
    if (!res.ok) throw new CounterStoreError("hit", res.status);
    const body = (await res.json().catch(() => null)) as unknown;
    const row = (Array.isArray(body) ? body[0] : body) as { allowed?: unknown; current_value?: unknown } | null;
    if (!row || typeof row.allowed !== "boolean" || !Number.isFinite(Number(row.current_value))) {
      throw new CounterStoreError("hit");
    }
    return { allowed: row.allowed, value: Number(row.current_value) };
  }

  async read(key: string): Promise<number> {
    if (!isCounterKey(key)) throw new RangeError("invalid counter key");
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${this.config.url}/rest/v1/ops_counters?key=eq.${encodeURIComponent(key)}&select=value,expires_at`,
        { headers: this.headers() },
      );
    } catch {
      throw new CounterStoreError("read");
    }
    if (!res.ok) throw new CounterStoreError("read", res.status);
    const rows = (await res.json().catch(() => null)) as { value?: unknown; expires_at?: unknown }[] | null;
    if (!Array.isArray(rows)) throw new CounterStoreError("read");
    const row = rows[0];
    if (!row) return 0;
    const expires = Date.parse(String(row.expires_at));
    if (Number.isFinite(expires) && expires <= Date.now()) return 0;
    const value = Number(row.value);
    if (!Number.isFinite(value)) throw new CounterStoreError("read");
    return value;
  }
}

const COUNTER_KEY = /^[a-z]+(?::[A-Za-z0-9_-]{1,64}){1,6}$/;

export function isCounterKey(key: unknown): key is string {
  return typeof key === "string" && key.length <= 200 && COUNTER_KEY.test(key);
}

export function assertCounterArgs(key: string, amount: number, limit: number, ttlSeconds: number): void {
  if (!isCounterKey(key)) throw new RangeError("invalid counter key");
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError("counter amount must be a non-negative integer");
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("counter limit must be a non-negative integer");
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) throw new RangeError("counter ttl must be a positive integer");
}

type Env = Record<string, string | undefined>;

/** The configured durable counter store, or null (callers then fail closed).
 *  Opt-in by OPS_COUNTER_STORE=postgrest so that no request reaches a table that has
 *  not been created; reuses SUPABASE_URL and the server-side secret key. */
export function resolveCounterStore(env: Env = process.env): CounterStore | null {
  if ((env.OPS_COUNTER_STORE ?? "").trim() !== "postgrest") return null;
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SECRET_KEY ?? env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return null;
  return new PostgrestCounterStore({ url: url.replace(/\/$/, ""), serviceKey });
}
