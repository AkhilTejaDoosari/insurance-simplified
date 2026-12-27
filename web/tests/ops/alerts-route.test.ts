// The site's own hourly warnings (/api/internal/alerts, D-149) and the workflow step that reads them.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/internal/alerts/route";
import { unrunKey } from "@/app/lib/ops/instructions-alert";
import { monthSpendKey, spendKey } from "@/app/lib/ops/spend-cap";

const values = new Map<string, number>();
let broken = false;
let configured = true;
vi.mock("@/app/lib/ops/counter-store", async (original) => ({
  ...(await original<object>()),
  resolveCounterStore: () =>
    configured
      ? { read: async (k: string) => { if (broken) throw new Error("down"); return values.get(k) ?? 0; }, hit: async () => ({ allowed: true }) }
      : null,
}));

const SECRET = "zz-fake-zz-fake-zz-fake";
const ask = (secret?: string) =>
  POST(new NextRequest("https://app.example/api/internal/alerts", { method: "POST", headers: secret ? { authorization: `Bearer ${secret}` } : {} }));

beforeEach(() => {
  values.clear();
  broken = false;
  configured = true;
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("OPS_DAILY_SPEND_CAP_USD", "2");
  vi.stubEnv("OPS_MONTHLY_SPEND_CAP_USD", "5");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/internal/alerts", () => {
  it("needs the secret, and never runs open", async () => {
    expect((await ask()).status).toBe(401);
    expect((await ask("wrong")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await ask(SECRET)).status).toBe(503);
  });

  it("409 when the engine was asked to wake and nobody saw it answer within 10 minutes", async () => {
    const asked = Math.floor(Date.now() / 1000) - 9 * 60;
    values.set("wake:asked", asked);
    expect((await ask(SECRET)).status).toBe(200);
    values.set("wake:asked", asked - 120);
    const failed = await ask(SECRET);
    expect(failed.status).toBe(409);
    expect((await failed.json()).alerts).toEqual(["engine_wake_failed"]);
    values.set(`wake:answered:${asked - 120}`, 1);
    expect((await ask(SECRET)).status).toBe(200);
  });

  it("200 below 80%, 409 from 80% of the day or the month, or when a check did not run", async () => {
    const now = Date.now();
    values.set(spendKey(now), 1_599_999);
    const quiet = await ask(SECRET);
    expect(quiet.status).toBe(200);
    expect(await quiet.json()).toEqual({ alerts: [], dayPercent: 79, monthPercent: 0, checksNotRun: 0 });
    values.set(spendKey(now), 1_600_000);
    values.set(monthSpendKey(now), 4_000_000);
    values.set(unrunKey(now), 2);
    const loud = await ask(SECRET);
    expect(loud.status).toBe(409);
    expect(await loud.json()).toEqual({
      alerts: ["daily_spend", "monthly_spend", "instructions_check_not_run"], dayPercent: 80, monthPercent: 80, checksNotRun: 2,
    });
  });

  it("503 when it can't know: no cap, no store, the database down", async () => {
    broken = true;
    expect((await ask(SECRET)).status).toBe(503);
    broken = false;
    configured = false;
    expect((await ask(SECRET)).status).toBe(503);
    configured = true;
    vi.stubEnv("OPS_MONTHLY_SPEND_CAP_USD", "");
    expect((await ask(SECRET)).status).toBe(503);
  });
});

describe("the workflow step", () => {
  const yaml = readFileSync(path.resolve(__dirname, "../../../.github/workflows/expire-sessions.yml"), "utf8");
  const step = yaml.slice(yaml.indexOf("- name: POST /api/internal/alerts"));
  const work = mkdtempSync(path.join(tmpdir(), "alerts-wf-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  writeFileSync(path.join(work, "step.sh"), step.slice(step.indexOf("run: |") + 6).split("\n").map((l) => l.slice(10)).join("\n"));
  writeFileSync(path.join(work, "curl"), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" >"$DIR/args"; cat >"$DIR/stdin"\n[ -n "$CODE" ] || exit 6\nprintf '{"alerts":[]}\\n%s' "$CODE"\n`);
  chmodSync(path.join(work, "curl"), 0o755);
  const run = (code: string, env: Record<string, string> = { CRON_SECRET: SECRET, APP_BASE_URL: "https://app.example/" }) => {
    const r = spawnSync("bash", [path.join(work, "step.sh")], { encoding: "utf8", env: { NODE_ENV: "test", PATH: `${work}:${process.env.PATH}`, DIR: work, CODE: code, ...env } });
    return { status: r.status, out: r.stdout + r.stderr };
  };

  it("runs after the sweep even when that failed, in the same job", () => {
    expect(yaml.indexOf("/api/internal/expire-sessions\n")).toBeLessThan(yaml.indexOf("- name: POST /api/internal/alerts"));
    expect(step).toContain("if: ${{ !cancelled() }}");
  });

  it("passes on 200 and on the old site's 404; fails on a warning, a refusal, a 503 and silence", () => {
    for (const [code, status] of [["200", 0], ["404", 0], ["409", 1], ["401", 1], ["503", 1], ["", 1]] as const) {
      const r = run(code);
      expect(r.status, code).toBe(status);
      expect(r.out).not.toContain(SECRET);
    }
    expect(readFileSync(path.join(work, "args"), "utf8")).not.toContain(SECRET);
    expect(readFileSync(path.join(work, "stdin"), "utf8")).toBe(`Authorization: Bearer ${SECRET}\n`);
  });

  it("skips with a notice without its settings, and refuses http", () => {
    expect(run("200", {})).toMatchObject({ status: 0, out: expect.stringContaining("::notice") });
    expect(run("200", { CRON_SECRET: SECRET, APP_BASE_URL: "http://app.example" }).status).toBe(1);
  });
});
