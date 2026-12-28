// The engine's server sleeps when nobody uses it (002, specs/002-aws-launch/data-model.md
// "EngineState"). This file starts it after a visitor's action and says how it is. Server-side only.
//
// The state is read from AWS and the engine each time, never kept in process memory. Two facts AWS
// cannot give are in the existing `ops_counters`: how many wakes today, and when a wake was asked
// for that the engine has not answered yet (the health alert needs that).
//
// ACCESS: like the S3 store, no AWS key: the website's own role on AWS Amplify (D-148). It may only
// look at servers and start this one. ENGINE_SLEEPS not 1 (local development, tests, a server that
// never sleeps): the engine counts as awake, nothing is asked.
//
// Callers get the state only. Ids, addresses and AWS's own words stay here; a refusal is logged
// with AWS's short error code.

import type { EC2Client } from "@aws-sdk/client-ec2";
import { resolveCounterStore, type CounterStore } from "@/app/lib/ops/counter-store";
import { clientIp, opaqueKey } from "@/app/lib/ops/rate-limit";

export type EngineState = "asleep" | "waking" | "awake" | "unavailable";
/** What /api/ready says about the engine. Asleep and waking are healthy. */
export type EngineHealth = "reachable" | "unreachable" | "asleep" | "waking" | "wake_failed";

/** The server gets a new id after a rebuild, so it is found by its name. */
export const ENGINE_SERVER_NAME = "insurance-app-engine";
/** Fixed (FR-003). Not AWS_REGION: the host fills that in with its own Region. */
export const ENGINE_REGION = "us-east-2";
/** Real wakes per UTC day, for all visitors together (FR-026). */
export const WAKES_PER_DAY = 40;
/** Of those, by one visitor (hashed IP). 35 while the owner and friends test (D-158): a start lasts at
 *  least 20 minutes, so the server's 12 hours run out first. MUST be 8 again before the public release. */
export const WAKES_PER_VISITOR = 35;
/** After a start that failed, the next one is tried no sooner than this. */
export const RETRY_START_S = 5 * 60;
/** A started engine that has not answered after this long is not coming. */
export const ANSWER_WITHIN_MS = 10 * 60_000;
/** The server runs at least 20 minutes before it sleeps by itself. One that stopped sooner was
 *  stopped by a limit (the hours of a day, the $14 stop) or could not start: starting it again at once
 *  would only repeat that, so the visitor is told instead of waiting for ever. */
export const SHORT_RUN_MS = 15 * 60_000;

const PROBE_MS = 3_000;
const AWS_MS = 8_000;
const DAY_S = 24 * 60 * 60;
const ASKED_KEY = "wake:asked";
const ASKED_TTL_S = 30 * DAY_S;

type Env = Record<string, string | undefined>;

// ------------------------------------------------------------------ the server, through AWS

export interface EngineServer {
  id: string;
  phase: "pending" | "running" | "stopping" | "stopped";
  /** When it was last started. */
  launchedAt: number;
}

export interface ServerControl {
  find(): Promise<EngineServer | null>;
  /** False: AWS says it can't be started yet (it is still stopping). */
  start(id: string): Promise<boolean>;
}

/** The operation and AWS's short code only: AWS's messages hold ids, roles and addresses. */
export class EngineServerError extends Error {
  /** `certain`: AWS (or our own limit) said no. Without an answer the start may have worked. */
  constructor(operation: string, readonly code: string, readonly certain = true) {
    super(`engine server ${operation} failed: ${code}`);
    this.name = "EngineServerError";
  }
}

export const EC2_CLIENT_OPTIONS = {
  maxAttempts: 3,
  requestHandler: { connectionTimeout: 3_000, socketTimeout: 5_000 },
} as const;

async function connect(): Promise<EC2Client> {
  const { EC2Client } = await import("@aws-sdk/client-ec2");
  return new EC2Client({ ...EC2_CLIENT_OPTIONS, region: ENGINE_REGION });
}

const PHASES = ["pending", "running", "stopping", "stopped"] as const;

export class Ec2ServerControl implements ServerControl {
  private client?: Promise<EC2Client>;

  constructor(private readonly options: { client?: EC2Client } = {}) {}

  private async call<T>(
    operation: string,
    run: (client: EC2Client, sdk: typeof import("@aws-sdk/client-ec2"), abortSignal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    try {
      this.client ??= this.options.client ? Promise.resolve(this.options.client) : connect();
      return await run(await this.client, await import("@aws-sdk/client-ec2"), AbortSignal.timeout(AWS_MS));
    } catch (err) {
      const e = err as { name?: unknown; $metadata?: { httpStatusCode?: number } } | null;
      const code = typeof e?.name === "string" && /^[A-Za-z.]{1,60}$/.test(e.name) ? e.name : "unknown";
      throw new EngineServerError(operation, code, e?.$metadata?.httpStatusCode !== undefined);
    }
  }

  async find(): Promise<EngineServer | null> {
    const answer = await this.call("find", (client, { DescribeInstancesCommand }, abortSignal) =>
      client.send(
        new DescribeInstancesCommand({
          Filters: [
            { Name: "tag:Name", Values: [ENGINE_SERVER_NAME] },
            { Name: "instance-state-name", Values: [...PHASES] }, // never a removed one
          ],
        }),
        { abortSignal },
      ),
    );
    const found: EngineServer[] = [];
    for (const i of answer.Reservations?.flatMap((r) => r.Instances ?? []) ?? []) {
      const phase = PHASES.find((p) => p === i.State?.Name);
      if (i.InstanceId && phase && i.LaunchTime) found.push({ id: i.InstanceId, phase, launchedAt: i.LaunchTime.getTime() });
    }
    // two only while a rebuild replaces one: the newer one is the engine
    return found.sort((a, b) => b.launchedAt - a.launchedAt)[0] ?? null;
  }

  async start(id: string): Promise<boolean> {
    try {
      await this.call("start", (client, { StartInstancesCommand }, abortSignal) =>
        client.send(new StartInstancesCommand({ InstanceIds: [id] }), { abortSignal }),
      );
      return true;
    } catch (err) {
      if (err instanceof EngineServerError && err.code === "IncorrectInstanceState") return false;
      throw err;
    }
  }
}

let testControl: ServerControl | undefined;
/** TESTS ONLY: the server the routes talk to. */
export function setEngineServerControl(control: ServerControl | undefined): void {
  testControl = control;
}

// ------------------------------------------------------------------ the state

export interface WakeDeps {
  env: Env;
  control: ServerControl;
  store: CounterStore | null;
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

function defaults(over: Partial<WakeDeps>): WakeDeps {
  const env = over.env ?? process.env;
  return {
    env,
    control: over.control ?? testControl ?? new Ec2ServerControl(),
    store: over.store !== undefined ? over.store : resolveCounterStore(env),
    fetchImpl: over.fetchImpl ?? ((url, init) => fetch(url, init)),
    now: over.now ?? Date.now,
    sleep: over.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))),
  };
}

/** Whether this deployment's engine can sleep at all. */
export function engineSleeps(env: Env = process.env): boolean {
  return env.ENGINE_SLEEPS === "1" && Boolean(env.ENGINE_URL);
}

/** The engine's own readiness answer: no document, no model call. */
async function answers(d: WakeDeps): Promise<boolean> {
  try {
    const res = await d.fetchImpl(`${(d.env.ENGINE_URL ?? "").replace(/\/+$/, "")}/ready`, {
      cache: "no-store",
      signal: AbortSignal.timeout(PROBE_MS),
    });
    await res.body?.cancel().catch(() => undefined);
    return res.ok;
  } catch {
    return false;
  }
}

/** The state of a server whose engine does not answer. */
function silentState(server: EngineServer | null, now: number): EngineState {
  if (!server) return "unavailable"; // removed
  const age = now - server.launchedAt;
  if (server.phase === "pending" || server.phase === "running") return age <= ANSWER_WITHIN_MS ? "waking" : "unavailable";
  if (age < SHORT_RUN_MS) return "unavailable";
  // AWS can't start a stopping server: the caller asks again when it has stopped
  return server.phase === "stopping" ? "waking" : "asleep";
}

/** Looks the server up. One that has been up for long gets a second question first: a single slow
 *  answer from a busy engine is not an outage. */
async function look(d: WakeDeps): Promise<{ server: EngineServer | null; state: EngineState }> {
  const server = await d.control.find();
  const state = silentState(server, d.now());
  if (server?.phase === "running" && state === "unavailable" && (await answers(d))) return { server, state: "awake" };
  return { server, state };
}

function logRefused(operation: string, err: unknown): void {
  const reason = err instanceof EngineServerError ? err.code : typeof err === "string" ? err : "counter_store";
  console.warn(JSON.stringify({ event: "engine.wake_refused", operation, reason }));
}

// ------------------------------------------------------------------ asked and answered

// `wake:asked` holds the second at which the oldest unanswered wake was asked for. The answer is a
// key of its own that names that second. Both live 30 days from their first write and the answer is
// always written later, so an answered wake can never look unanswered.
const answeredKey = (asked: number) => `wake:answered:${asked}`;

async function unansweredSince(store: CounterStore): Promise<number | null> {
  const asked = await store.read(ASKED_KEY);
  return asked > 0 && (await store.read(answeredKey(asked))) === 0 ? asked * 1000 : null;
}

async function noteAsked(store: CounterStore, now: number): Promise<void> {
  const asked = await store.read(ASKED_KEY);
  if (asked > 0 && (await store.read(answeredKey(asked))) === 0) return; // keep the first one
  const second = Math.floor(now / 1000);
  // Raised to now, never above it. Refused = another request has just raised it.
  if (second > asked) await store.hit(ASKED_KEY, second - asked, second, ASKED_TTL_S);
}

async function noteAnswered(d: WakeDeps): Promise<void> {
  try {
    if (!d.store) return;
    const since = await unansweredSince(d.store);
    if (since !== null) await d.store.hit(answeredKey(since / 1000), 1, 1, ASKED_TTL_S);
  } catch {
    // The engine is awake whatever the counters say; the next look notes it.
  }
}

// ------------------------------------------------------------------ one start per sleep

// Many requests can see the same sleeping server. One of them takes a claim named after this sleep
// (the server's last start) and is the only one that starts it and is counted. After a start that
// worked the server has a new last start, so the claim is spent. After one that failed the claim
// ends by itself and the next request may try again; until then `refused` tells the others.
const released = (sleep: number) => `wake:released:${sleep}`;
const claimed = (sleep: number, turn: number) => `wake:claim:${sleep}:${turn}`;
const refused = (sleep: number, turn: number) => `wake:refused:${sleep}:${turn}`;
const failed = (key: string) => `${key}:failed`;
/** "Still stopping" gives the claim back at once, but not endlessly. */
const MAX_TURNS = 5;

/** Counted before the start, so a counter that fails means no wake. A start that AWS then refuses is
 *  added to a second counter that lifts the limit by one: only real starts use up the day. */
async function count(store: CounterStore, key: string, limit: number): Promise<boolean> {
  return (await store.hit(key, 1, limit + (await store.read(failed(key))), 2 * DAY_S)).allowed;
}

async function startOnce(d: WakeDeps, store: CounterStore, server: EngineServer, visitor: string): Promise<{ state: EngineState; started: boolean }> {
  const is = (state: EngineState, started = false) => ({ state, started });
  const sleep = Math.floor(server.launchedAt / 1000);
  const day = new Date(d.now()).toISOString().slice(0, 10);
  const perDay = `wake:day:${day}`;
  const perVisitor = `wake:visitor:${visitor}:${day}`;
  const turn = await store.read(released(sleep));
  const others = async () => is((await store.read(refused(sleep, turn))) > 0 ? "unavailable" : "waking");

  // Before the claim: a visitor at the limit must not hold it against the others.
  const [used, given] = await Promise.all([store.read(perVisitor), store.read(failed(perVisitor))]);
  if (used >= WAKES_PER_VISITOR + given) {
    if ((await store.read(claimed(sleep, turn))) > 0) return others();
    logRefused("start", "visitor_limit");
    return is("unavailable");
  }
  // Only now: a visitor over the limit is not a failed wake for the health alert.
  await noteAsked(store, d.now());
  const claimedAt = d.now();
  if (!(await store.hit(claimed(sleep, turn), 1, 1, RETRY_START_S)).allowed) return others();

  const charged: string[] = [];
  const undo = async () => {
    for (const key of charged) await store.hit(failed(key), 1, Number.MAX_SAFE_INTEGER, 2 * DAY_S).catch(() => undefined);
  };
  try {
    for (const [key, limit] of [[perDay, WAKES_PER_DAY], [perVisitor, WAKES_PER_VISITOR]] as const) {
      if (!(await count(store, key, limit))) throw new EngineServerError("start", key === perDay ? "daily_limit" : "visitor_limit");
      charged.push(key);
    }
    if (await d.control.start(server.id)) return is("waking", true);
    await undo();
    await store.hit(released(sleep), 1, MAX_TURNS, DAY_S);
    return is("waking");
  } catch (err) {
    if (err instanceof EngineServerError && err.certain) await undo();
    // Ends with the claim, never after it: the next try starts clean.
    const left = Math.max(1, RETRY_START_S - Math.ceil((d.now() - claimedAt) / 1000) - 1);
    await store.hit(refused(sleep, turn), 1, 1, left).catch(() => undefined);
    throw err;
  }
}

// ------------------------------------------------------------------ what callers use

/** Only looks: never starts anything. */
export async function readEngineState(over: Partial<WakeDeps> = {}): Promise<EngineState> {
  const d = defaults(over);
  if (!engineSleeps(d.env)) return "awake";
  let state: EngineState;
  if (await answers(d)) state = "awake";
  else {
    try {
      state = (await look(d)).state;
    } catch (err) {
      logRefused("look", err);
      return "unavailable";
    }
  }
  if (state === "awake") await noteAnswered(d);
  return state;
}

/** Starts the server if it sleeps. Call it only for something a visitor asked for that needs the
 *  engine, never when a page opens. `headers`: the visitor's request, for the limit per visitor.
 *  `started`: this call started it. */
export async function wakeEngine(headers: Headers, over: Partial<WakeDeps> = {}): Promise<{ state: EngineState; started: boolean }> {
  const d = defaults(over);
  const is = (state: EngineState, started = false) => ({ state, started });
  if (!engineSleeps(d.env)) return is("awake");
  if (await answers(d)) {
    await noteAnswered(d);
    return is("awake");
  }
  const store = d.store;
  try {
    const { server, state } = await look(d);
    if (state === "awake") await noteAnswered(d);
    else if (state !== "asleep" && store) await noteAsked(store, d.now()).catch(() => undefined);
    if (state !== "asleep" || !server) return is(state);
    if (!store) {
      logRefused("start", "counter_store"); // no count, no wake (fail closed)
      return is("unavailable");
    }
    const visitor = await opaqueKey(`ip:${clientIp(headers) ?? "unknown"}`, d.env.OPS_COUNTER_KEY_SALT);
    return await startOnce(d, store, server, visitor);
  } catch (err) {
    logRefused("start", err); // the $14 stop, no free server at AWS, AWS or the counters down
    return is("unavailable");
  }
}

/** After a start: waits a few minutes for the engine to answer and notes it, so a visitor who
 *  closed the page does not leave a good wake looking like a failed one. Run it with next/server
 *  `after`; being cut off early does no harm. */
export async function noteWhenAwake(over: Partial<WakeDeps> = {}): Promise<void> {
  const d = defaults(over);
  for (const until = d.now() + 4 * 60_000; d.now() < until; ) {
    await d.sleep(10_000);
    if (await answers(d)) return noteAnswered(d);
  }
}

/** A wake that nobody saw answered within 10 minutes. Reads the counters. */
export async function wakeLeftUnanswered(store: CounterStore, now: number): Promise<boolean> {
  const since = await unansweredSince(store);
  return since !== null && now - since > ANSWER_WITHIN_MS;
}

/** For /api/ready and the 15-minute health alert. Never starts anything. */
export async function engineHealth(over: Partial<WakeDeps> = {}): Promise<EngineHealth> {
  const d = defaults(over);
  if (await answers(d)) {
    if (engineSleeps(d.env)) await noteAnswered(d);
    return "reachable";
  }
  if (!engineSleeps(d.env)) return "unreachable";
  try {
    if (!d.store) return "unreachable"; // no counters: every wake would be refused
    const { server, state } = await look(d);
    // The AWS database sleeps too, and reading a counter wakes it: 15-minute checks would use up its free
    // hours (D-149). With the server off, a wake nobody saw answered is told by /api/internal/alerts.
    if (d.env.DATABASE_PROVIDER?.trim() === "amplify" && (server?.phase === "stopping" || server?.phase === "stopped")) return "asleep";
    const since = await unansweredSince(d.store);
    if (state === "awake") {
      await noteAnswered(d);
      return "reachable";
    }
    // Whatever the server does now, a wake that nobody saw answered is a failure until one is.
    if (since !== null && d.now() - since > ANSWER_WITHIN_MS) return "wake_failed";
    if (!server) return "unreachable";
    if (server.phase === "stopping" || server.phase === "stopped") return "asleep";
    return state === "waking" ? "waking" : "unreachable";
  } catch (err) {
    logRefused("look", err);
    return "unreachable";
  }
}
