// Scheduled ops jobs (P8): Supabase keep-alive, spend alert at 80% of the daily cap, daily
// test upload. Static checks on the three workflows, then each script against fakes: a fake
// `curl` for the two Supabase reads (the key on stdin only, never printed), and a fake app
// server for the daily upload (local readers only: cloudConsent false; the session is
// always closed; a failed read fails the run).
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const wf = (name: string) => readFileSync(path.join(REPO, ".github/workflows", name), "utf8");
const KEY = "zz-fake-ops-key-zz"; // not a real value
const work = mkdtempSync(path.join(tmpdir(), "ops-sched-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe("ops workflows (static)", () => {
  const files = {
    "supabase-keepalive.yml": "infra/ops/supabase-keepalive.sh",
    "spend-alert.yml": "infra/ops/spend-alert.sh",
    "daily-upload-check.yml": "infra/ops/daily-upload-check.mjs",
  };
  for (const [file, script] of Object.entries(files)) {
    it(`${file}: scheduled + manual, read-only token, pinned first-party actions, runs ${script}`, () => {
      const t = wf(file);
      expect(t).toMatch(/^on:\n {2}schedule:\n {4}- cron: "[\d*]+ [\d*]+ \* \* \*"/m);
      expect(t).toMatch(/^ {2}workflow_dispatch:/m);
      expect(t).toMatch(/^permissions:\n {2}contents: read$/m);
      const uses = [...t.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
      for (const u of uses) expect(["actions/checkout@v7", "actions/setup-node@v7"]).toContain(u);
      expect(t).toContain("persist-credentials: false");
      expect(t).toMatch(/timeout-minutes: \d+/);
      expect(t).toContain(script);
      expect(existsSync(path.join(REPO, script))).toBe(true);
    });
  }
  it("names its secrets and variables, never a value", () => {
    expect(wf("supabase-keepalive.yml")).toContain("SUPABASE_OPS_KEY: ${{ secrets.SUPABASE_OPS_KEY }}");
    expect(wf("supabase-keepalive.yml")).toContain("SUPABASE_URL: ${{ vars.SUPABASE_URL }}");
    expect(wf("spend-alert.yml")).toContain("OPS_DAILY_SPEND_CAP_USD: ${{ vars.OPS_DAILY_SPEND_CAP_USD }}");
    expect(wf("daily-upload-check.yml")).toContain("APP_BASE_URL: ${{ vars.APP_BASE_URL }}");
    expect(wf("daily-upload-check.yml")).toContain("OPS_CHECK_TOKEN: ${{ secrets.OPS_CHECK_TOKEN }}");
    expect(wf("spend-alert.yml")).toMatch(/cron: "\d+ \* \* \* \*"/); // hourly: warns before the cap
  });
});

// ------------------------------------------------------------- Supabase reads, fake curl
const bin = path.join(work, "bin");
mkdirSync(bin);
writeFileSync(
  path.join(bin, "curl"),
  `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$FAKE_DIR/args"\ncat > "$FAKE_DIR/stdin"\nprintf '%s' "\${FAKE_BODY:-[]}"\nexit "\${FAKE_EXIT:-0}"\n`,
);
chmodSync(path.join(bin, "curl"), 0o755);

function runSh(script: string, env: Record<string, string>) {
  const dir = mkdtempSync(path.join(work, "run-"));
  const r = spawnSync("bash", [path.join(REPO, "infra/ops", script)], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, FAKE_DIR: dir, ...env } as unknown as NodeJS.ProcessEnv,
  });
  const read = (f: string) => (existsSync(path.join(dir, f)) ? readFileSync(path.join(dir, f), "utf8") : null);
  return { status: r.status, out: `${r.stdout}${r.stderr}`, args: read("args"), stdin: read("stdin") };
}
const SUPA = { SUPABASE_URL: "https://proj.supabase.example/", SUPABASE_OPS_KEY: KEY };

describe("supabase-keepalive.sh", () => {
  it("skips with a notice when the key or URL is missing", () => {
    for (const env of [{}, { SUPABASE_URL: SUPA.SUPABASE_URL }, { SUPABASE_OPS_KEY: KEY }] as Record<string, string>[]) {
      const r = runSh("supabase-keepalive.sh", env);
      expect(r.status).toBe(0);
      expect(r.out).toContain("::notice");
      expect(r.args).toBeNull();
    }
  });
  it("reads one key over https with the key on stdin only, prints nothing it read", () => {
    const r = runSh("supabase-keepalive.sh", { ...SUPA, FAKE_BODY: '[{"key":"spend:day:2026-11-30"}]' });
    expect(r.status).toBe(0);
    expect(r.args).toContain("https://proj.supabase.example/rest/v1/ops_counters?select=key&limit=1");
    expect(r.args).toMatch(/--fail/);
    expect(r.args).not.toContain(KEY);
    expect(r.stdin).toBe(`apikey: ${KEY}\nAuthorization: Bearer ${KEY}\n`);
    expect(r.out).not.toContain(KEY);
    expect(r.out).not.toContain("spend:day");
  });
  it("fails on a refused read and on a non-https URL", () => {
    expect(runSh("supabase-keepalive.sh", { ...SUPA, FAKE_EXIT: "22" }).status).not.toBe(0);
    const plain = runSh("supabase-keepalive.sh", { ...SUPA, SUPABASE_URL: "http://proj.example" });
    expect(plain.status).not.toBe(0);
    expect(plain.args).toBeNull();
  });
});

describe("spend-alert.sh (80% of the daily cap)", () => {
  const ALERT = { ...SUPA, OPS_DAILY_SPEND_CAP_USD: "2", SPEND_ALERT_DAY: "2026-11-30" };
  it("skips with a notice until the key, URL and cap are configured", () => {
    const r = runSh("spend-alert.sh", { ...SUPA });
    expect(r.status).toBe(0);
    expect(r.out).toContain("::notice");
    expect(r.args).toBeNull();
  });
  it("passes below 80%, reading today's key only", () => {
    for (const body of ["[]", '[{"value":1599999,"expires_at":"2026-12-02T00:00:00Z"}]']) {
      const r = runSh("spend-alert.sh", { ...ALERT, FAKE_BODY: body });
      expect(r.status, body).toBe(0);
      expect(r.args).toContain("https://proj.supabase.example/rest/v1/ops_counters?key=eq.spend:day:2026-11-30&select=value,expires_at");
      expect(r.out).not.toContain(KEY);
      expect(r.out).not.toMatch(/\$\d/); // a percentage only, no amounts
    }
  });
  it("fails (the owner's alert) at 80% and above", () => {
    for (const micro of [1_600_000, 1_999_999, 2_000_000, 9_000_000]) {
      const r = runSh("spend-alert.sh", { ...ALERT, FAKE_BODY: `[{"value":${micro},"expires_at":"x"}]` });
      expect(r.status, String(micro)).not.toBe(0);
      expect(r.out).toContain("::error title=Daily spend at");
    }
    const custom = runSh("spend-alert.sh", { ...ALERT, SPEND_ALERT_PERCENT: "50", FAKE_BODY: '[{"value":1000000}]' });
    expect(custom.status).not.toBe(0);
  });
  describe("the month (002 T045)", () => {
    const MONTH = { ...SUPA, OPS_MONTHLY_SPEND_CAP_USD: "5", SPEND_ALERT_DAY: "2026-11-30" };
    const body = (micro: number) => `[{"value":${micro},"expires_at":"x"}]`;
    it("the workflow passes the monthly variable", () => {
      expect(wf("spend-alert.yml")).toContain("OPS_MONTHLY_SPEND_CAP_USD: ${{ vars.OPS_MONTHLY_SPEND_CAP_USD }}");
    });
    it("alerts at 80% of the month, reading this month's key", () => {
      const below = runSh("spend-alert.sh", { ...MONTH, FAKE_BODY: body(3_999_999) });
      expect(below.status, below.out).toBe(0);
      expect(below.args).toContain("ops_counters?key=eq.spend:month:2026-11&select=value,expires_at");
      expect(below.out).toContain("Daily spend alert skipped");
      expect(below.out).not.toMatch(/\$\d/);
      const at = runSh("spend-alert.sh", { ...MONTH, FAKE_BODY: body(4_000_000) });
      expect(at.status).not.toBe(0);
      expect(at.out).toContain("::error title=Monthly spend at 80%");
    });
    it("says so when only the monthly cap is not configured, and still checks the day", () => {
      const r = runSh("spend-alert.sh", { ...ALERT, FAKE_BODY: body(1_600_000) });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain("::notice title=Monthly spend alert skipped");
    });
    it("a daily alert does not hide the monthly one, and either alone fails the run", () => {
      const both = runSh("spend-alert.sh", { ...ALERT, ...MONTH, FAKE_BODY: body(4_500_000) });
      expect(both.status).not.toBe(0);
      expect(both.out).toContain("Daily spend at");
      expect(both.out).toContain("Monthly spend at");
      const dayOnly = runSh("spend-alert.sh", { ...ALERT, ...MONTH, FAKE_BODY: body(1_700_000) });
      expect(dayOnly.status).not.toBe(0);
      expect(dayOnly.out).not.toContain("::error title=Monthly");
    });
    it("fails closed on a bad monthly cap, answer or read", () => {
      for (const cap of ["0", "-1", "abc"]) expect(runSh("spend-alert.sh", { ...MONTH, OPS_MONTHLY_SPEND_CAP_USD: cap }).status).not.toBe(0);
      expect(runSh("spend-alert.sh", { ...MONTH, FAKE_BODY: "<html>" }).status).not.toBe(0);
      expect(runSh("spend-alert.sh", { ...MONTH, FAKE_EXIT: "22" }).status).not.toBe(0);
    });
  });
  it("fails closed on an unreadable counter, a bad answer or a bad cap", () => {
    expect(runSh("spend-alert.sh", { ...ALERT, FAKE_EXIT: "22" }).status).not.toBe(0);
    expect(runSh("spend-alert.sh", { ...ALERT, FAKE_BODY: "<html>" }).status).not.toBe(0);
    expect(runSh("spend-alert.sh", { ...ALERT, FAKE_BODY: '[{"value":"x"}]' }).status).not.toBe(0);
    for (const cap of ["0", "-1", "abc"]) expect(runSh("spend-alert.sh", { ...ALERT, OPS_DAILY_SPEND_CAP_USD: cap }).status).not.toBe(0);
  });
});

// ------------------------------------------------------------- daily upload, fake app
interface Seen {
  method: string;
  url: string;
  cookie?: string;
  check?: string;
  body: string;
}
let server: Server;
let base = "";
let seen: Seen[] = [];
let jobStatus = "completed";
let pollsBeforeDone = 1;
/** What /api/engine/wake answers, call by call (the last one stays); empty = no such route. */
let wakeStates: string[] = [];
const SID = "s-daily-1";
const CAP = "cap-zz-secret";

beforeAll(async () => {
  server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString("latin1");
    seen.push({ method: req.method!, url: req.url!, cookie: req.headers.cookie, check: req.headers["x-ops-check"] as string, body });
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(data));
    };
    const authed = req.headers.cookie === `sid_cap=${CAP}`;
    if (req.method === "POST" && req.url === "/api/upload") {
      if (!body.includes("%PDF-")) return json(400, {});
      return json(201, { sessionId: SID }, { "set-cookie": `sid_cap=${CAP}; Path=/; HttpOnly; Secure; SameSite=Lax` });
    }
    if (!authed) return json(401, {});
    if (req.url === "/api/engine/wake" && wakeStates.length)
      return json(200, { state: wakeStates.length > 1 ? wakeStates.shift() : wakeStates[0] });
    if (req.method === "POST" && req.url === "/api/extract") return json(202, { sessionId: SID, jobs: [{ status: "uploaded" }] });
    if (req.method === "GET" && req.url === `/api/jobs/${SID}`) {
      if (pollsBeforeDone-- > 0) return json(200, { done: false, jobs: [{ status: "parsing" }] });
      return json(200, {
        done: true,
        jobs: [{ status: jobStatus }],
        engine: { documents: jobStatus === "completed" ? [{ pages: 2, facts: [], openItems: [{ page: 1 }], checksIncomplete: false }] : [] },
      });
    }
    if (req.method === "DELETE" && req.url === `/api/upload?sessionId=${SID}`) return json(200, { deleted: true });
    if (req.method === "GET" && req.url === `/api/results/${SID}`) return json(404, {});
    return json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function runCheck(env: Record<string, string>) {
  seen = [];
  try {
    const { stdout } = await promisify(execFile)("node", [path.join(REPO, "infra/ops/daily-upload-check.mjs")], {
      env: { PATH: process.env.PATH, DAILY_CHECK_POLL_MS: "10", DAILY_CHECK_TIMEOUT_S: "20", ...env } as unknown as NodeJS.ProcessEnv,
    });
    return { status: 0, out: stdout };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { status: err.code, out: `${err.stdout}${err.stderr}` };
  }
}

describe("daily-upload-check.mjs (fake app)", () => {
  it("skips with a notice when APP_BASE_URL is not set", async () => {
    const r = await runCheck({});
    expect(r.status).toBe(0);
    expect(r.out).toContain("::notice");
    expect(seen).toEqual([]);
  });

  it("refuses plain http to a remote host before sending anything", async () => {
    const r = await runCheck({ APP_BASE_URL: "http://app.example" });
    expect(r.status).not.toBe(0);
    expect(seen).toEqual([]);
  });

  it("uploads the synthetic fixture, reads without consent, waits, checks, closes the session", async () => {
    jobStatus = "completed";
    pollsBeforeDone = 2;
    const r = await runCheck({ APP_BASE_URL: base, OPS_CHECK_TOKEN: "zz-bypass-zz" });
    expect(r.status, r.out).toBe(0);
    const steps = seen.map((s) => `${s.method} ${s.url}`);
    expect(steps[0]).toBe("POST /api/upload");
    expect(steps[1]).toBe("POST /api/extract");
    expect(steps.slice(-2)).toEqual([`DELETE /api/upload?sessionId=${SID}`, `GET /api/results/${SID}`]);
    expect(steps.filter((s) => s === `GET /api/jobs/${SID}`).length).toBe(3);
    expect(seen[0].body).toContain('filename="daily-check-plan-a.pdf"');
    expect(seen[0].body).toContain(readFileSync(path.join(REPO, "web/tests/fixtures/plan-a.pdf"), "latin1").slice(0, 200));
    expect(JSON.parse(seen[1].body)).toEqual({ sessionId: SID, cloudConsent: false }); // never a paid call
    expect(seen.every((s) => s.check === "zz-bypass-zz")).toBe(true);
    expect(r.out).not.toContain("zz-bypass-zz");
    expect(r.out).not.toContain(CAP);
    expect(r.out).toContain("session closed");
  });

  it("wakes a sleeping engine, waits for it, asks again for one that was still stopping, then reads (002)", async () => {
    jobStatus = "completed";
    pollsBeforeDone = 1;
    wakeStates = ["waking", "asleep", "waking", "waking", "awake"];
    try {
      const r = await runCheck({ APP_BASE_URL: base });
      expect(r.status, r.out).toBe(0);
      expect(r.out).toContain("engine awake");
      const steps = seen.map((s) => `${s.method} ${s.url}`);
      expect(steps.filter((s) => s.endsWith("/api/engine/wake"))).toEqual(["POST", "GET", "POST", "GET", "GET"].map((m) => `${m} /api/engine/wake`));
      expect(steps.indexOf(`GET /api/jobs/${SID}`)).toBeGreaterThan(steps.lastIndexOf("GET /api/engine/wake"));
    } finally {
      wakeStates = [];
    }
  });

  it.each([
    ["unavailable", ["waking", "unavailable"], {}],
    ["never answering", ["waking"], { DAILY_CHECK_WAKE_TIMEOUT_S: "0.05" }],
    ["always asleep", ["asleep"], {}],
  ])("an engine that does not wake (%s) fails the run, and the session is still closed", async (_name, states, env) => {
    wakeStates = [...states];
    try {
      const r = await runCheck({ APP_BASE_URL: base, ...env });
      expect(r.status).not.toBe(0);
      expect(r.out).toContain("the engine did not wake");
      expect(seen.some((s) => s.method === "DELETE")).toBe(true);
    } finally {
      wakeStates = [];
    }
  });

  it("fails the run when a job does not complete, and still closes the session", async () => {
    jobStatus = "failed";
    pollsBeforeDone = 0;
    const r = await runCheck({ APP_BASE_URL: base });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("::error");
    expect(seen.some((s) => s.method === "DELETE")).toBe(true);
  });

  it("only ever ships the public synthetic fixture (generated, documented in fixtures/README.md)", () => {
    const script = readFileSync(path.join(REPO, "infra/ops/daily-upload-check.mjs"), "utf8");
    expect(script).toContain('"../../web/tests/fixtures/plan-a.pdf"');
    expect(readFileSync(path.join(REPO, "web/tests/fixtures/README.md"), "utf8")).toContain("generated by `npm run gen-fixtures`");
    // tracked in git and allowed by the private-data guard
    expect(execFileSync("git", ["-C", REPO, "ls-files", "web/tests/fixtures/plan-a.pdf"], { encoding: "utf8" }).trim()).toBe(
      "web/tests/fixtures/plan-a.pdf",
    );
  });
});
