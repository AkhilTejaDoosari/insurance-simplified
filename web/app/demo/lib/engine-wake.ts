// The reading engine's server sleeps when unused (002 US2). The screens ask for it here, only after
// something the visitor did, and wait until it answers. The two lines are fixed by
// specs/002-aws-launch/data-model.md "EngineState".

export const READER_STARTING = "The reader is starting. This takes about 2 minutes.";
export const READER_UNAVAILABLE = "The reading service is unavailable right now. Please try again later.";

export type EngineAnswer = "waking" | "awake" | "unavailable";

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Asks to wake in one wait: at first, once more for a server that was still stopping, and one spare. */
const MAX_ASKS = 3;
/** Looks in a row without any answer before giving up. */
const MAX_SILENT = 3;
export const POLL_MS = 5_000;
/** The server says "unavailable" 10 minutes after a start; this only ends a wait it never ends. */
export const GIVE_UP_MS = 13 * 60_000;

async function ask(method: "GET" | "POST", fetchImpl: FetchLike): Promise<"asleep" | EngineAnswer | null> {
  try {
    const r = await fetchImpl("/api/engine/wake", { method, cache: "no-store" });
    const s = r.ok ? ((await r.json()) as { state?: unknown } | null)?.state : null;
    return s === "asleep" || s === "waking" || s === "awake" || s === "unavailable" ? s : null;
  } catch {
    return null;
  }
}

/** One wait: each call looks once, and wakes the engine if it sleeps (`onAsleep` runs first: the
 *  start itself takes a few seconds, and the visitor should already see why they wait). */
export function engineWatch(
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
  onAsleep: () => void = () => {},
): () => Promise<EngineAnswer> {
  let asks = 0;
  let silent = 0;
  return async () => {
    let state = await ask("GET", fetchImpl);
    if (state === "asleep") {
      onAsleep();
      // refused (too many requests) or asked too often: it is not going to start for this visitor
      state = asks++ < MAX_ASKS ? await ask("POST", fetchImpl) : "unavailable";
      if (state === null || state === "asleep") return "unavailable";
    }
    if (state !== null) {
      silent = 0;
      return state;
    }
    return ++silent < MAX_SILENT ? "waking" : "unavailable";
  };
}

/** Wakes the engine if needed and waits for it. `onWaking` runs once, when there is a wait.
 *  "stopped": the visitor went elsewhere. */
export async function waitForEngine(opts: {
  signal: AbortSignal;
  onWaking?: () => void;
  fetchImpl?: FetchLike;
  pollMs?: number;
}): Promise<"awake" | "unavailable" | "stopped"> {
  let told = false;
  const tell = () => {
    if (!told && !opts.signal.aborted) opts.onWaking?.();
    told = true;
  };
  const next = engineWatch(opts.fetchImpl, tell);
  const until = Date.now() + GIVE_UP_MS;
  for (;;) {
    const state = await next();
    if (opts.signal.aborted) return "stopped";
    if (state !== "waking") return state;
    if (Date.now() > until) return "unavailable";
    tell();
    await new Promise((done) => setTimeout(done, opts.pollMs ?? POLL_MS));
    if (opts.signal.aborted) return "stopped";
  }
}
