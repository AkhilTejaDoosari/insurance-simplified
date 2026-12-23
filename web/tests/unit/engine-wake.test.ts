// The sleeping engine (002 T041; data-model.md "EngineState"): the real AWS SDK against a local fake
// EC2. Only a POST starts the server, at most 40 times a day; every refusal says "unavailable";
// nobody waits for ever; and answers and logs never hold an id, an address or AWS's words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));

import { after } from "next/server";
import { GET, POST } from "@/app/api/engine/wake/route";
import {
  ENGINE_REGION,
  engineHealth,
  noteWhenAwake,
  readEngineState,
  setEngineServerControl,
  wakeEngine,
  WAKES_PER_DAY,
  type WakeDeps,
} from "@/app/lib/engine/wake";
import { MemoryCounterStore } from "../ops/memory-counter-store";
import { FakeEc2, SECRET_ID } from "./helpers/fake-ec2";

const MIN = 60_000;
const ENV = { ENGINE_URL: "https://engine.test/", AWS_ROLE_ARN: "arn:aws:iam::111122223333:role/insurance-app-web" };

let ec2: FakeEc2;
let clock: number;
let store: MemoryCounterStore;
let engineUp: boolean;
let probes: string[];
let warned: string[];
let deps: Partial<WakeDeps>;

beforeEach(async () => {
  clock = Date.UTC(2026, 11, 23, 12, 0, 0);
  store = new MemoryCounterStore(() => clock);
  engineUp = false;
  probes = [];
  warned = [];
  ec2 = await FakeEc2.begin();
  ec2.now = () => clock;
  deps = {
    env: ENV,
    control: ec2.control(),
    store,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
    fetchImpl: async (url) => {
      probes.push(url);
      if (!engineUp) throw new TypeError("fetch failed");
      return new Response("{}");
    },
  };
  vi.spyOn(console, "warn").mockImplementation((line: string) => void warned.push(line));
});
afterEach(async () => {
  setEngineServerControl(undefined);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(after).mockClear();
  await ec2.stop();
});

const wake = () => wakeEngine(deps);
const read = () => readEngineState(deps);
const health = () => engineHealth(deps);

describe("without AWS_ROLE_ARN nothing changes", () => {
  it("the engine counts as awake and neither AWS nor the engine is asked", async () => {
    deps.env = { ENGINE_URL: ENV.ENGINE_URL };
    expect(await wake()).toEqual({ state: "awake", started: false });
    expect(await read()).toBe("awake");
    expect(ec2.log).toEqual([]);
    expect(probes).toEqual([]);
    expect(store.values.size).toBe(0);
  });
});

describe("what the state is", () => {
  it("an engine that answers is awake, without asking AWS", async () => {
    engineUp = true;
    expect(await read()).toBe("awake");
    expect((await wake()).state).toBe("awake");
    expect(probes[0]).toBe("https://engine.test/ready");
    expect(ec2.log).toEqual([]);
  });

  it.each([
    ["stopped", 90, "asleep"],
    ["stopping", 90, "waking"],
    ["pending", 0, "waking"],
    ["running", 2, "waking"],
    ["running", 9.9, "waking"],
    ["running", 10.1, "unavailable"], // no answer after 10 minutes
    ["stopped", 3, "unavailable"], // started and shut down again at once: a limit
    ["stopping", 3, "unavailable"],
  ] as const)("%s, last started %s minutes ago: %s", async (phase, minutes, state) => {
    ec2.set(phase, minutes);
    expect(await read()).toBe(state);
    expect(ec2.starts).toBe(0);
  });

  it("a removed server, or one with another name, is unavailable", async () => {
    expect(await read()).toBe("unavailable");
    ec2.set("stopped", 90);
    ec2.servers[0].name = "something-else";
    expect((await wake()).state).toBe("unavailable");
    expect(ec2.starts).toBe(0);
  });

  it("after a rebuild the newer server is the engine", async () => {
    ec2.set("stopped", 900);
    ec2.servers.push({ id: "i-new", phase: "stopped", launchedAt: clock - 60 * MIN });
    expect((await wake()).state).toBe("waking");
    expect(ec2.log).toContain("StartInstances i-new");
  });

  it("one slow answer of a server that has been up for long is not an outage", async () => {
    ec2.set("running", 60);
    let first = true;
    deps.fetchImpl = async () => {
      if (first) {
        first = false;
        throw new Error("timeout");
      }
      return new Response("{}");
    };
    expect(await read()).toBe("awake");
  });

  it("AWS refusing to say is unavailable", async () => {
    ec2.refuse = { DescribeInstances: "UnauthorizedOperation" };
    expect(await read()).toBe("unavailable");
    expect((await wake()).state).toBe("unavailable");
  });
});

describe("waking", () => {
  it("looking never starts it; asking does, once, and it is awake when the engine answers", async () => {
    ec2.set("stopped", 90);
    for (let i = 0; i < 5; i++) expect(await read()).toBe("asleep");
    expect(await health()).toBe("asleep");
    expect(ec2.starts).toBe(0);
    expect(await wake()).toEqual({ state: "waking", started: true });
    expect(await wake()).toEqual({ state: "waking", started: false }); // a second visitor
    expect(ec2.log.filter((l) => l.startsWith("Start"))).toEqual([`StartInstances ${SECRET_ID}`]);
    expect(await store.read("wake:day:2026-12-23")).toBe(1);
    clock += 2 * MIN;
    engineUp = true;
    expect(await read()).toBe("awake");
  });

  it("a stopping server is waking; the next call starts it", async () => {
    ec2.set("stopping", 90);
    expect(await wake()).toEqual({ state: "waking", started: false });
    expect(ec2.starts).toBe(0);
    ec2.servers[0].phase = "stopped";
    expect(await wake()).toEqual({ state: "waking", started: true });
  });

  it("AWS still calling it stopping at the start itself is waking too", async () => {
    ec2.set("stopped", 90);
    ec2.refuse = { StartInstances: "IncorrectInstanceState" };
    expect(await wake()).toEqual({ state: "waking", started: false });
  });

  it.each(["UnauthorizedOperation", "InsufficientInstanceCapacity"])("a start refused with %s is unavailable; the log has the code only", async (code) => {
    ec2.set("stopped", 90);
    ec2.refuse = { StartInstances: code };
    expect(await wake()).toEqual({ state: "unavailable", started: false });
    expect(warned.join()).toContain(code);
    expect(warned.join()).not.toMatch(/zz-leak|i-0|arn:|engine\.test/);
  });

  it(`starts at most ${WAKES_PER_DAY} times per UTC day, and again the next day`, async () => {
    for (let i = 0; i < WAKES_PER_DAY; i++) {
      ec2.set("stopped", 90);
      expect((await wake()).started).toBe(true);
    }
    ec2.set("stopped", 90);
    expect(await wake()).toEqual({ state: "unavailable", started: false });
    expect(ec2.starts).toBe(40);
    clock += 12 * 60 * MIN;
    expect((await wake()).started).toBe(true);
  });

  it("no counter, no wake: none configured, or any read or write failing", async () => {
    ec2.set("stopped", 90);
    deps.store = null;
    expect((await wake()).state).toBe("unavailable");
    deps.store = store;
    store.failNext = 1; // the first read
    expect((await wake()).state).toBe("unavailable");
    const hit = store.hit.bind(store);
    for (const broken of ["wake:asked", "wake:day"]) {
      store.values.clear();
      store.hit = async (key, ...rest) => {
        if (key.startsWith(broken)) throw new Error("down");
        return hit(key, ...rest);
      };
      expect((await wake()).state, broken).toBe("unavailable");
    }
    expect(ec2.starts).toBe(0);
  });

  it("the daily running limit: the server shuts down right after the wake, and the visitor ends at unavailable", async () => {
    ec2.set("stopped", 90);
    expect((await wake()).state).toBe("waking");
    clock += MIN;
    ec2.servers[0].phase = "running";
    expect(await read()).toBe("waking");
    ec2.servers[0].phase = "stopping";
    expect(await read()).toBe("unavailable");
    ec2.servers[0].phase = "stopped";
    expect(await wake()).toEqual({ state: "unavailable", started: false }); // no loop of starts
    expect(ec2.starts).toBe(1);
  });
});

describe("a failed wake (contracts/alerts.md)", () => {
  it("is asked for and not answered within 10 minutes, whatever the server does later, until the engine answers", async () => {
    ec2.set("stopped", 90);
    await wake();
    ec2.servers[0].phase = "running";
    clock += 9 * MIN;
    expect(await health()).toBe("waking");
    await wake(); // asking again does not restart the 10 minutes
    clock += 2 * MIN;
    expect(await health()).toBe("wake_failed");
    clock += 60 * MIN;
    ec2.servers[0].phase = "stopped"; // it went to sleep again: still a failure
    expect(await health()).toBe("wake_failed");
    engineUp = true;
    expect(await health()).toBe("reachable");
    engineUp = false;
    expect(await health()).toBe("asleep");
    expect(ec2.starts).toBe(1); // the health check started nothing
  });

  it("a refused start is one too", async () => {
    ec2.set("stopped", 90);
    ec2.refuse = { StartInstances: "UnauthorizedOperation" };
    await wake();
    expect(await health()).toBe("asleep");
    clock += 11 * MIN;
    expect(await health()).toBe("wake_failed");
  });

  it("a good wake is noted although the visitor left, also the next one", async () => {
    for (let i = 0; i < 2; i++) {
      ec2.set("stopped", 90);
      engineUp = false;
      await wake();
      const upAt = clock + 2 * MIN;
      deps.fetchImpl = async () => {
        if (clock < upAt) throw new Error("down");
        return new Response("{}");
      };
      await noteWhenAwake(deps);
      expect(clock).toBeLessThan(upAt + MIN);
      deps.fetchImpl = async () => {
        throw new Error("down");
      };
      ec2.set("stopped", 30);
      clock += 60 * MIN;
      expect(await health()).toBe("asleep");
    }
  });

  it("the note stops waiting after 4 minutes", async () => {
    const began = clock;
    await noteWhenAwake(deps);
    expect(clock - began).toBeLessThanOrEqual(5 * MIN);
  });

  it("an answered wake never looks unanswered when the counters expire", async () => {
    ec2.set("stopped", 90);
    await wake();
    clock += 2 * MIN;
    engineUp = true;
    await read();
    engineUp = false;
    for (let day = 0; day < 35; day++) {
      ec2.set("stopped", 90);
      expect(await health(), `day ${day}`).toBe("asleep");
      clock += 24 * 60 * MIN;
    }
  });

  it("a server up for more than 10 minutes without an answer, a removed one, or no counters: not healthy", async () => {
    ec2.set("running", 30);
    expect(await health()).toBe("unreachable");
    ec2.servers = [];
    expect(await health()).toBe("unreachable");
    ec2.set("stopped", 90);
    store.failNext = 1;
    expect(await health()).toBe("unreachable");
    deps.store = null;
    expect(await health()).toBe("unreachable");
  });
});

describe("the route", () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    ec2.now = Date.now;
    setEngineServerControl(ec2.control());
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).startsWith("https://engine.test")) throw new TypeError("fetch failed");
      return real(url, init);
    });
  });

  it("GET never wakes; POST wakes; both answer 200 with the state only", async () => {
    ec2.set("stopped", 90);
    const looked = await GET();
    expect(looked.status).toBe(200);
    expect(await looked.json()).toEqual({ state: "asleep" });
    expect(ec2.starts).toBe(0);
    expect(after).not.toHaveBeenCalled();
    const woke = await POST();
    expect(woke.status).toBe(200);
    expect(await woke.json()).toEqual({ state: "waking" });
    expect(woke.headers.get("cache-control")).toBe("no-store");
    expect(ec2.starts).toBe(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("a refusal is 200 { state: unavailable }, with nothing of AWS in it", async () => {
    ec2.set("stopped", 90);
    ec2.refuse = { StartInstances: "UnauthorizedOperation" };
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"state":"unavailable"}');
  });
});

it("the Region is fixed, whatever Vercel puts in AWS_REGION", () => {
  expect(ENGINE_REGION).toBe("us-east-2");
});
