// The screens' side of the sleeping engine (002 T042): look first, wake only if it sleeps, and end
// every wait: awake, unavailable, or the visitor left.
import { afterEach, describe, expect, it, vi } from "vitest";
import { GIVE_UP_MS, waitForEngine } from "@/app/demo/lib/engine-wake";

afterEach(() => vi.useRealTimers());

/** Answers in turn; the last one stays. A number is an HTTP error, "down" no answer. */
function world(gets: (string | number)[], posts: (string | number)[] = []) {
  const log: string[] = [];
  const fetchImpl = async (_url: string, init?: RequestInit) => {
    const m = init!.method!;
    log.push(m);
    const list = m === "GET" ? gets : posts;
    const a = list.length > 1 ? list.shift()! : list[0];
    if (a === "down") throw new TypeError("offline");
    return typeof a === "number" ? new Response("{}", { status: a }) : new Response(JSON.stringify({ state: a }));
  };
  return { log, fetchImpl };
}
const wait = (w: ReturnType<typeof world>, onWaking = vi.fn(), signal = new AbortController().signal) =>
  waitForEngine({ signal, onWaking, fetchImpl: w.fetchImpl, pollMs: 1 });

describe("waitForEngine", () => {
  it("awake: one look, no wake, no line", async () => {
    const w = world(["awake"]);
    const line = vi.fn();
    expect(await wait(w, line)).toBe("awake");
    expect(w.log).toEqual(["GET"]);
    expect(line).not.toHaveBeenCalled();
  });

  it("asleep: woken once, the line once, then awake", async () => {
    const w = world(["asleep", "waking", "waking", "awake"], ["waking"]);
    const line = vi.fn();
    expect(await wait(w, line)).toBe("awake");
    expect(w.log).toEqual(["GET", "POST", "GET", "GET", "GET"]);
    expect(line).toHaveBeenCalledTimes(1);
  });

  it("still stopping: asked again when it has stopped", async () => {
    const w = world(["waking", "asleep", "waking", "awake"], ["waking"]);
    expect(await wait(w)).toBe("awake");
    expect(w.log.filter((m) => m === "POST")).toHaveLength(1);
  });

  it.each([
    ["a refused start", ["asleep"], ["unavailable"], 1],
    ["too many requests", ["asleep"], [429], 1],
    ["a server that never stays up", ["asleep"], ["waking"], 3],
    ["a limit that stops it again", ["asleep", "waking", "unavailable"], ["waking"], 1],
    ["an app that does not answer", ["down"], [], 0],
    ["an app that answers errors", [500], [], 0],
  ] as const)("%s ends at unavailable", async (_name, gets, posts, asks) => {
    const w = world([...gets], [...posts]);
    expect(await wait(w)).toBe("unavailable");
    expect(w.log.filter((m) => m === "POST")).toHaveLength(asks);
  });

  it("one lost answer does not end the wait", async () => {
    expect(await wait(world(["waking", "down", 502, "waking", "awake"]))).toBe("awake");
  });

  it("never waits for ever", async () => {
    vi.useFakeTimers();
    const done = waitForEngine({ signal: new AbortController().signal, fetchImpl: world(["waking"]).fetchImpl });
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS + 60_000);
    expect(await done).toBe("unavailable");
  });

  it("stops when the visitor leaves", async () => {
    const stop = new AbortController();
    const w = world(["waking"]);
    const done = wait(w, vi.fn(() => stop.abort()), stop.signal);
    expect(await done).toBe("stopped");
    expect(w.log).toHaveLength(1);
  });
});
