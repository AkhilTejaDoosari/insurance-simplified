// Health alert (sprint item 8): the workflow's shape, then infra/ops/health-alert.mjs against
// a fake app: both routes must answer 200; a 503, a timeout or a dead host fails the run;
// one retry absorbs a single dropped request; nothing but names and states is printed.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const SCRIPT = path.join(REPO, "infra/ops/health-alert.mjs");
const TOKEN = "zz-bypass-zz";

let server: Server;
let base = "";
let seen: { method?: string; url: string; check?: string }[] = [];
let ready = { status: 200, body: { ready: true, checks: { supabase: "reachable", engine: "reachable" } } as unknown };
let health = 200;
let dropFirst = 0;
let hang = false;

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url!, check: req.headers["x-ops-check"] as string | undefined });
    if (hang) return; // never answers: the script's timeout must fire
    if (dropFirst > 0) {
      dropFirst--;
      res.writeHead(502).end();
      return;
    }
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.url === "/api/health") return json(health, { ok: health === 200 });
    if (req.url === "/api/ready") return json(ready.status, ready.body);
    return json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function run(env: Record<string, string>) {
  seen = [];
  try {
    const { stdout } = await promisify(execFile)("node", [SCRIPT], {
      env: { PATH: process.env.PATH, HEALTH_TIMEOUT_MS: "300", ...env } as unknown as NodeJS.ProcessEnv,
    });
    return { status: 0, out: stdout };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { status: err.code, out: `${err.stdout}${err.stderr}` };
  }
}

describe("health-alert.yml (static)", () => {
  const t = readFileSync(path.join(REPO, ".github/workflows/health-alert.yml"), "utf8");
  it("runs every 15 minutes and by hand, on pinned first-party actions, with a read-only checkout", () => {
    expect(t).toMatch(/^on:\n {2}schedule:\n {4}- cron: "4,19,34,49 \* \* \* \*"/m);
    expect(t).toMatch(/^ {2}workflow_dispatch:/m);
    const uses = [...t.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    for (const u of uses) expect(["actions/checkout@v7", "actions/setup-node@v7"]).toContain(u);
    expect(t).toContain("persist-credentials: false");
    expect(t).toMatch(/timeout-minutes: \d+/);
  });
  it("may write issues and read contents, nothing else", () => {
    expect(t).toMatch(/^permissions:\n {2}contents: read\n {2}issues: write\n\n/m);
  });
  it("opens or comments on one issue when the check fails, and closes it after recovery", () => {
    expect(t).toContain("if: failure() && steps.check.outcome == 'failure'");
    expect(t).toContain('gh issue create --title "$HEALTH_ISSUE_TITLE"');
    expect(t).toContain('gh issue comment "$n"');
    expect(t).toContain("if: success()");
    expect(t).toContain('gh issue close "$n"');
    expect(t).not.toMatch(/\$\{\{ github\.event\./); // no event text reaches a shell
  });
  it("names its variable and secret, never a value", () => {
    expect(t).toContain("APP_BASE_URL: ${{ vars.APP_BASE_URL }}");
    expect(t).toContain("OPS_CHECK_TOKEN: ${{ secrets.OPS_CHECK_TOKEN }}");
    expect(t).toContain("node infra/ops/health-alert.mjs");
  });
});

describe("health-alert.mjs (fake app)", () => {
  it("skips with a notice when APP_BASE_URL is not set", async () => {
    const r = await run({});
    expect(r.status).toBe(0);
    expect(r.out).toContain("::notice");
    expect(seen).toEqual([]);
  });

  it("refuses plain http to a remote host before sending anything", async () => {
    const r = await run({ APP_BASE_URL: "http://app.example" });
    expect(r.status).not.toBe(0);
    expect(seen).toEqual([]);
  });

  it("passes when both routes answer 200, sending the bypass header and never printing it", async () => {
    health = 200;
    ready = { status: 200, body: { ready: true, checks: { supabase: "reachable", engine: "reachable" } } };
    const r = await run({ APP_BASE_URL: base, OPS_CHECK_TOKEN: TOKEN });
    expect(r.status, r.out).toBe(0);
    expect(seen.map((s) => s.url)).toEqual(["/api/health", "/api/ready"]);
    expect(seen.every((s) => s.check === TOKEN)).toBe(true);
    expect(r.out).not.toContain(TOKEN);
    expect(r.out).toContain("engine=reachable");
  });

  it("fails when the engine is down behind /api/ready, naming the failed check", async () => {
    health = 200;
    ready = { status: 503, body: { ready: false, checks: { supabase: "reachable", engine: "unreachable" } } };
    const r = await run({ APP_BASE_URL: base });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("::error");
    expect(r.out).toContain("engine=unreachable");
  });

  it("a sleeping or waking engine is healthy, and the job only looks: it never wakes it (002)", async () => {
    health = 200;
    for (const engine of ["asleep", "waking"]) {
      ready = { status: 200, body: { ready: true, checks: { supabase: "reachable", engine } } };
      const r = await run({ APP_BASE_URL: base });
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain(`engine=${engine}`);
      expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /api/health", "GET /api/ready"]);
    }
  });

  it("a failed wake fails the run and says so (002, contracts/alerts.md)", async () => {
    health = 200;
    ready = { status: 503, body: { ready: false, checks: { supabase: "reachable", engine: "wake_failed" } } };
    const r = await run({ APP_BASE_URL: base });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("a wake was asked for and the engine does not answer within 10 minutes");
    expect(seen.every((s) => s.method === "GET" && !s.url.includes("wake"))).toBe(true);
  });

  it("fails when the web app itself is down", async () => {
    health = 500;
    ready = { status: 200, body: { ready: true, checks: {} } };
    const r = await run({ APP_BASE_URL: base });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("/api/health 500 FAIL");
  });

  it("one dropped request is retried, not an outage", async () => {
    health = 200;
    ready = { status: 200, body: { ready: true, checks: {} } };
    dropFirst = 1;
    const r = await run({ APP_BASE_URL: base });
    expect(r.status, r.out).toBe(0);
    expect(seen.map((s) => s.url)).toEqual(["/api/health", "/api/health", "/api/ready"]);
  });

  it("a route that never answers times out and fails the run", async () => {
    hang = true;
    try {
      const r = await run({ APP_BASE_URL: base, HEALTH_ATTEMPTS: "1" });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain("timed out");
    } finally {
      hang = false;
    }
  });

  it("prints only check names and states, never other text from the answer", async () => {
    health = 200;
    ready = { status: 503, body: { ready: false, checks: { engine: "secret value with spaces", supabase: "reachable" }, error: "zz-leak-zz" } };
    const r = await run({ APP_BASE_URL: base });
    expect(r.out).not.toContain("secret value");
    expect(r.out).not.toContain("zz-leak-zz");
    expect(r.out).toContain("supabase=reachable");
  });
});
