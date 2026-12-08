// Hidden-instruction check alert (D-090, owner 2026-12-08: "alert, not silence"). When the
// engine's check could not run on a consented read (no checker, a cap, an error), no AI read
// that document (fail-closed). That is logged and counted in the durable ops counter the
// hourly ops alert reads (infra/ops/instructions-alert.sh): never the document, its name or
// any of its text - a count per UTC day.
import { resolveCounterStore, type CounterStore } from "@/app/lib/ops/counter-store";

/** The engine's codes for a check that could not run (engine/app/recovery/instructions.py). */
export const CHECK_FAILED = "instructions_check_failed";

interface Checked {
  instructions_check?: { status?: string | null; reason?: string | null } | null;
}

/** True when the engine's check could not give a verdict: not run, or every attempt failed. */
export function checkUnrun(x: Checked): boolean {
  const c = x.instructions_check;
  if (!c) return false;
  return c.status === "not_run" || (c.status === "flagged" && c.reason === CHECK_FAILED);
}

export const unrunKey = (nowMs: number) => `alert:instructions_unrun:day:${new Date(nowMs).toISOString().slice(0, 10)}`;
const TTL_SECONDS = 3 * 24 * 60 * 60; // the alert reads today's key; kept a little longer

/** One read to count: its extraction and, when the same result can be seen again (a
 *  background job polled after it ended), an opaque id that makes it count once. */
export interface Read {
  extraction: Checked;
  once?: string;
}

/** Log and count the reads whose check could not run. Never throws: a counter failure is
 *  logged and the read goes on (the documents were already held). */
export async function recordUnrunChecks(
  reads: Iterable<Read>,
  deps: { store?: CounterStore | null; now?: () => number; log?: (line: string) => void } = {},
): Promise<number> {
  const unrun = [...reads].filter((r) => checkUnrun(r.extraction));
  if (unrun.length === 0) return 0;
  const log = deps.log ?? ((line: string) => console.warn(line));
  const store = deps.store !== undefined ? deps.store : resolveCounterStore();
  if (!store) {
    log(JSON.stringify({ alert: "instructions_check_unrun", count: unrun.length, counted: false, why: "no_counter_store" }));
    return unrun.length;
  }
  try {
    let count = 0;
    for (const r of unrun) {
      // a job's result is counted the first time it is seen (limit 1 on its own marker)
      if (r.once && !(await store.hit(`alert:instructions_seen:${r.once}`, 1, 1, TTL_SECONDS)).allowed) continue;
      count++;
    }
    if (count > 0) {
      await store.hit(unrunKey((deps.now ?? Date.now)()), count, Number.MAX_SAFE_INTEGER, TTL_SECONDS);
      log(JSON.stringify({ alert: "instructions_check_unrun", count }));
    }
    return count;
  } catch {
    log(JSON.stringify({ alert: "instructions_check_unrun", count: unrun.length, counted: false, why: "counter_store_failed" }));
    return unrun.length;
  }
}
