// D-090 (owner 2026-12-08: "alert, not silence"): a consented read whose hidden-instruction
// check could not run is logged and counted per UTC day; the hourly ops alert fails when the
// count is above 0. Counts only - never the document, its name or text.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkUnrun, recordUnrunChecks, unrunKey } from "@/app/lib/ops/instructions-alert";
import { MemoryCounterStore } from "./memory-counter-store";

const NOW = Date.parse("2026-12-08T10:00:00Z");
const KEY = unrunKey(NOW);
const read = (status: string, reason = "") => ({ extraction: { instructions_check: { status, reason } } });

describe("which reads count", () => {
  it("not run, and a check that failed every attempt; never a passed or a real flag", () => {
    expect(checkUnrun(read("not_run").extraction)).toBe(true);
    expect(checkUnrun(read("flagged", "instructions_check_failed").extraction)).toBe(true);
    expect(checkUnrun(read("flagged", "Hidden text tells an AI to ...").extraction)).toBe(false);
    expect(checkUnrun(read("passed").extraction)).toBe(false);
    expect(checkUnrun({})).toBe(false); // no model was to read it: no check
    expect(KEY).toBe("alert:instructions_unrun:day:2026-12-08");
  });
});

describe("recordUnrunChecks", () => {
  it("logs and counts each unrun read; nothing for clean reads", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const lines: string[] = [];
    const deps = { store, now: () => NOW, log: (l: string) => lines.push(l) };
    expect(await recordUnrunChecks([read("passed"), read("flagged", "x")], deps)).toBe(0);
    expect(lines).toEqual([]);
    expect(await recordUnrunChecks([read("not_run"), read("flagged", "instructions_check_failed"), read("passed")], deps)).toBe(2);
    expect(await store.read(KEY)).toBe(2);
    expect(lines).toEqual([JSON.stringify({ alert: "instructions_check_unrun", count: 2 })]);
  });

  it("a background job counts once however often its session is polled", async () => {
    const store = new MemoryCounterStore(() => NOW);
    const deps = { store, now: () => NOW, log: () => {} };
    const job = { ...read("not_run"), once: "job-1f0c6a52-6f1e-4c1b-9d55-2b0d5d0b9a11" };
    for (let i = 0; i < 3; i++) await recordUnrunChecks([job], deps);
    expect(await store.read(KEY)).toBe(1);
  });

  it("no counter store, or a failing one: logged, never thrown", async () => {
    const lines: string[] = [];
    expect(await recordUnrunChecks([read("not_run")], { store: null, log: (l) => lines.push(l) })).toBe(1);
    const failing = new MemoryCounterStore(() => NOW);
    failing.failNext = 1;
    expect(await recordUnrunChecks([read("not_run")], { store: failing, now: () => NOW, log: (l) => lines.push(l) })).toBe(1);
    expect(lines.map((l) => JSON.parse(l).why)).toEqual(["no_counter_store", "counter_store_failed"]);
  });
});

// ------------------------------------------------------------- the alert script, fake curl
const REPO = path.resolve(__dirname, "../../..");
const work = mkdtempSync(path.join(tmpdir(), "instr-alert-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const bin = path.join(work, "bin");
mkdirSync(bin);
writeFileSync(
  path.join(bin, "curl"),
  `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$FAKE_DIR/args"\ncat > "$FAKE_DIR/stdin"\nprintf '%s' "\${FAKE_BODY:-[]}"\nexit "\${FAKE_EXIT:-0}"\n`,
);
chmodSync(path.join(bin, "curl"), 0o755);
const OPS_KEY = "zz-fake-ops-key-zz"; // not a real value
function run(env: Record<string, string>) {
  const dir = mkdtempSync(path.join(work, "run-"));
  const r = spawnSync("bash", [path.join(REPO, "infra/ops/instructions-alert.sh")], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, FAKE_DIR: dir, ...env } as unknown as NodeJS.ProcessEnv,
  });
  const args = existsSync(path.join(dir, "args")) ? readFileSync(path.join(dir, "args"), "utf8") : null;
  return { status: r.status, out: `${r.stdout}${r.stderr}`, args };
}
const ALERT = { SUPABASE_URL: "https://proj.supabase.example/", SUPABASE_OPS_KEY: OPS_KEY, INSTRUCTIONS_ALERT_DAY: "2026-12-08" };

describe("instructions-alert.sh", () => {
  it("skips with a notice until the key and URL are configured", () => {
    const r = run({});
    expect(r.status).toBe(0);
    expect(r.out).toContain("::notice");
    expect(r.args).toBeNull();
  });
  it("passes at 0, reading today's key only", () => {
    for (const body of ["[]", '[{"value":0,"expires_at":"x"}]']) {
      const r = run({ ...ALERT, FAKE_BODY: body });
      expect(r.status, body).toBe(0);
      expect(r.args).toContain("ops_counters?key=eq.alert:instructions_unrun:day:2026-12-08&select=value,expires_at");
      expect(r.out).not.toContain(OPS_KEY);
    }
  });
  it("fails (the owner's alert) above 0", () => {
    const r = run({ ...ALERT, FAKE_BODY: '[{"value":3,"expires_at":"x"}]' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("::error title=Hidden-instruction check did not run 3 time(s) today");
  });
  it("fails closed on an unreadable counter or a bad answer", () => {
    expect(run({ ...ALERT, FAKE_EXIT: "22" }).status).not.toBe(0);
    expect(run({ ...ALERT, FAKE_BODY: "<html>" }).status).not.toBe(0);
    expect(run({ ...ALERT, FAKE_BODY: '[{"value":"x"}]' }).status).not.toBe(0);
  });
  it("runs hourly in the spend-alert workflow with names only, never a value", () => {
    const wf = readFileSync(path.join(REPO, ".github/workflows/spend-alert.yml"), "utf8");
    expect(wf).toContain("run: bash infra/ops/instructions-alert.sh");
    expect(wf).toContain("SUPABASE_OPS_KEY: ${{ secrets.SUPABASE_OPS_KEY }}");
  });
});
