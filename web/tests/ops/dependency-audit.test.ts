// The dependency audit in CI (002 T021): pinned tools, and scripts/audit-deps.mjs against a
// fake `npx` (no network): findings fail, moderate ones do not, and no answer is a failure.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const bin = mkdtempSync(path.join(tmpdir(), "audit-"));
afterAll(() => rmSync(bin, { recursive: true, force: true }));
writeFileSync(path.join(bin, "npx"), `#!/usr/bin/env bash\nprintf '%s' "$FAKE_BODY"\nexit "$FAKE_EXIT"\n`);
chmodSync(path.join(bin, "npx"), 0o755);

function audit(body: unknown, exit = 1) {
  const r = spawnSync(process.execPath, [path.join(REPO, "web/scripts/audit-deps.mjs")], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, FAKE_BODY: typeof body === "string" ? body : JSON.stringify(body), FAKE_EXIT: String(exit) } as unknown as NodeJS.ProcessEnv,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
const report = (severity: string | null) => {
  const counts: Record<string, number> = { low: 0, moderate: 0, high: 0, critical: 0 };
  if (severity) counts[severity] = 1;
  const lib = { name: "lib", severity, range: "<2", via: [{ url: "https://github.com/advisories/GHSA-x" }] };
  return { vulnerabilities: severity ? { lib } : {}, metadata: { vulnerabilities: counts } };
};

describe("dependency audit", () => {
  it("fails on high and critical, and names them", () => {
    for (const s of ["high", "critical"]) {
      const r = audit(report(s));
      expect(r.status).toBe(1);
      expect(r.out).toContain(`::error title=Web audit::lib <2: ${s} https://github.com/advisories/GHSA-x`);
    }
  });
  it("passes when clean, and counts a moderate one without failing", () => {
    expect(audit(report(null), 0).status).toBe(0);
    const r = audit(report("moderate"));
    expect(r.status).toBe(0);
    expect(r.out).toContain("1 moderate");
  });
  it("fails, and says it is not a finding, when the lookup gave no report", () => {
    for (const body of ["", "<html>", { error: { code: "ENOTFOUND" } }, { message: "audit endpoint returned an error" }, "null"]) {
      const r = audit(body);
      expect(r.status).toBe(1);
      expect(r.out).toContain("the advisory lookup did not work");
    }
  });
  it("CI runs both audits, with exact tool versions and actions pinned to a commit", () => {
    const ci = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
    const job = ci.slice(ci.indexOf("\n  audit:"), ci.indexOf("\n  e2e:"));
    expect(job).toContain("run: node scripts/audit-deps.mjs");
    expect(job).toContain("run: python3 scripts/audit_deps.py");
    expect(job).not.toContain("continue-on-error");
    const uses = [...job.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    expect(uses).toHaveLength(3);
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
    expect(readFileSync(path.join(REPO, "web/scripts/audit-deps.mjs"), "utf8")).toMatch(/"npm@\d+\.\d+\.\d+"/);
    expect(readFileSync(path.join(REPO, "engine/scripts/audit_deps.py"), "utf8")).toMatch(/"pip-audit==\d+\.\d+\.\d+"/);
  });
});
