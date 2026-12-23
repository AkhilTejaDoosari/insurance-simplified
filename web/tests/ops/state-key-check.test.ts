// infra/ops/state-key-check.sh (002 T005): run with fake `terraform` and `aws` on PATH. It must
// find a leaked key wherever it sits in the state, never print a value, and never pass by accident.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const KEYS = ["ENGINE_SERVICE_TOKEN", "ENGINE_ANTHROPIC_API_KEY", "ENGINE_GEMINI_PAID_API_KEY"];
const VALUE = 'zz-fake"\\$zz'; // needs escaping in JSON, so a plain text search would miss it
const work = mkdtempSync(path.join(tmpdir(), "state-keys-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const fake = (name: string, body: string) => {
  writeFileSync(path.join(work, name), `#!/usr/bin/env bash\necho "$*" >> "${work}/calls"\n${body}\n`);
  chmodSync(path.join(work, name), 0o755);
};
fake("terraform", `cat "${work}/state"`);
fake("aws", 'printf "%s\\n" "$FAKE_VALUE"');

const state = (value: string | null, names = KEYS) => ({
  resources: names.map((k) => ({ instances: [{ attributes: { name: `/insurance-app/${k}`, value, has_value_wo: true } }] })),
});
function run(content: unknown, value = VALUE) {
  writeFileSync(path.join(work, "state"), JSON.stringify(content));
  writeFileSync(path.join(work, "calls"), "");
  const r = spawnSync("bash", [path.join(REPO, "infra/ops/state-key-check.sh")], {
    cwd: REPO,
    encoding: "utf8",
    env: { NODE_ENV: "test", PATH: `${work}:${process.env.PATH}`, FAKE_VALUE: value },
  });
  const log = r.stdout + r.stderr;
  expect(log + readFileSync(path.join(work, "calls"), "utf8")).not.toContain("zz-fake");
  return { code: r.status, log };
}

describe("state-key-check.sh", () => {
  it("passes when no key is in the state", () => {
    const r = run(state(null));
    expect(r.code).toBe(0);
    for (const k of KEYS) expect(r.log).toContain(`not in state    /insurance-app/${k}`);
  });

  it("fails when a key is in the state, also inside a longer text", () => {
    for (const leaked of [VALUE, `x=${VALUE};`]) {
      const r = run(state(leaked));
      expect(r.code).toBe(1);
      expect(r.log).toContain("FOUND IN STATE  /insurance-app/ENGINE_SERVICE_TOKEN");
    }
  });

  it("never passes by accident: placeholder, unreadable key or another state", () => {
    expect(run(state(null), "PLACEHOLDER").log).toContain("NOT PASTED YET");
    expect(run(state(null), "PLACEHOLDER").code).toBe(1);
    expect(run(state(null), "").code).toBe(1);
    const other = run(state(null, []));
    expect(other.code).toBe(1);
    expect(other.log).toContain("WRONG STATE");
  });
});
