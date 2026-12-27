// A new engine version (002 T022, T023; FR-020, FR-021): static checks on engine-release.yml, then
// infra/ops/release.sh with fake aws, gh, docker and curl on PATH.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(REPO, p), "utf8");
const code = read(".github/workflows/engine-release.yml").replace(/^\s*#.*$/gm, "");
function job(name: string): string {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z]+:\\n|(?![\\s\\S]))`, "m").exec(code);
  expect(m, `job ${name}`).not.toBeNull();
  return m![1];
}

describe("engine-release.yml", () => {
  it("only the job behind the production environment gets an identity, and only the release role", () => {
    expect(job("release")).toMatch(/^    environment: production$/m);
    expect(code.match(/role-to-assume: \S.*$/gm)).toHaveLength(1);
    expect(job("release")).toContain("role/insurance-boot-github-release");
    expect(code).not.toMatch(/github-apply|terraform-deployer/);
    for (const name of ["scan", "tests"]) expect(job(name)).not.toMatch(/id-token|environment:|role-to-assume/);
  });

  it("stores no AWS key; the account number is a secret only so that logs mask it", () => {
    expect(code).not.toMatch(/aws-access-key-id|aws-secret-access-key|AWS_ACCESS_KEY|AWS_SECRET/i);
    expect(new Set([...code.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]))).toEqual(new Set(["AWS_ACCOUNT_ID"]));
    expect(job("release")).toContain("mask-aws-account-id: true");
  });

  it("pins every action to a commit and the scanner to a digest", () => {
    const uses = [...code.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    expect(code).toMatch(/aquasec\/trivy:[\d.]+@sha256:[0-9a-f]{64}/);
  });

  it("scans before anything else, blocks on high and critical, and needs CI before the approval", () => {
    expect(job("scan")).toContain("--severity HIGH,CRITICAL --ignore-unfixed");
    expect(job("scan")).toContain("--exit-code 1");
    expect(job("scan")).toMatch(/^ +scan --severity CRITICAL$/m); // Caddy: nothing after it hides a failure
    expect(job("scan").indexOf("aquasec/trivy")).toBeLessThan(job("scan").indexOf("docker save"));
    expect(job("tests")).toMatch(/needs: scan/);
    expect(job("release")).toMatch(/needs: \[scan, tests\]/);
    expect(job("release")).toContain("IMAGE_SHA256: ${{ needs.scan.outputs.sha256 }}");
  });

  it("runs for main only, and stays off until AWS and the domain are set up", () => {
    expect(code).toMatch(/^on:\n  push:\n    branches: \[main\]/m);
    expect(code).not.toMatch(/pull_request|workflow_run|repository_dispatch|schedule/);
    expect(job("scan")).toContain("if: github.ref == 'refs/heads/main'");
    expect(job("scan")).toMatch(/\[ "\$READY" = "true" \] && \[ -n "\$ENGINE_PUBLIC_HOST" \]/);
    for (const name of ["tests", "release"]) expect(job(name)).toContain("if: needs.scan.outputs.ready == 'true'");
  });

  it("every accepted weakness has a dated reason above it", () => {
    const lines = read("infra/engine-vps/trivyignore").split("\n").filter(Boolean);
    lines.forEach((l, i) => {
      if (!l.startsWith("#")) expect(lines[i - 1] ?? "", l).toMatch(/^#.*20\d\d-\d\d-\d\d/);
    });
  });
});

describe("release.sh", () => {
  const work = mkdtempSync(path.join(tmpdir(), "release-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const calls = path.join(work, "calls");
  const output = path.join(work, "output");
  const image = path.join(work, "image.tar.gz");
  const pushed = path.join(work, "pushed");
  const ACCOUNT = "111122223333"; // AWS's documentation account
  const DIGEST = `sha256:${"a".repeat(64)}`;
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  const fake = (name: string, body: string) => {
    writeFileSync(path.join(work, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${calls}"\n${body}\n`);
    chmodSync(path.join(work, name), 0o755);
  };
  fake("gh", 'echo "$FAKE_CI"');
  fake("curl", 'exit "${FAKE_CURL:-0}"');
  fake("docker", `case "$1" in login) cat >/dev/null;; push) touch "${pushed}"; exit "\${FAKE_PUSH:-0}";; esac`);
  fake(
    "aws",
    `case "$1 $2" in
  "sts get-caller-identity") echo ${ACCOUNT};;
  "ecr get-login-password") echo private-password;;
  "ecr describe-images") if [ -f "${pushed}" ]; then echo ${DIGEST}; else echo ImageNotFound >&2; exit 254; fi;;
  "ec2 describe-instances") echo "\${FAKE_IDS-i-0abc}";;
  "ssm describe-instance-information") echo "\${FAKE_PING:-Online}";;
  "ssm send-command") echo cmd-1;;
  "ssm get-command-invocation") case "$*" in *StandardOutput*) printf 'noise private-value\\ndeploy: pulling ${ACCOUNT}.dkr.ecr.us-east-2.amazonaws.com/x\\ndeploy: healthy\\n';; *) echo "\${FAKE_STATE:-Success}";; esac;;
esac`,
  );
  beforeEach(() => {
    writeFileSync(calls, "");
    writeFileSync(output, "");
    writeFileSync(image, "the scanned image");
    rmSync(pushed, { force: true });
  });
  const good = {
    GITHUB_SHA: SHA,
    IMAGE_SHA256: createHash("sha256").update("the scanned image").digest("hex"),
    IMAGE_DIGEST: DIGEST,
    ENGINE_PUBLIC_HOST: "engine.example.com",
    ENGINE_WEB_URL: "https://site.example.app",
  };
  const run = (args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync("bash", [path.join(REPO, "infra/ops/release.sh"), ...args], {
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: `${work}:${process.env.PATH}`, GITHUB_OUTPUT: output, RELEASE_WAIT_SECONDS: "0", ...good, ...env },
    });
    return { code: r.status, log: r.stdout + r.stderr, calls: readFileSync(calls, "utf8"), output: readFileSync(output, "utf8") };
  };

  it("ci: goes on only when CI passed for this commit", () => {
    const ok = run(["ci"], { FAKE_CI: "completed success" });
    expect(ok.code).toBe(0);
    expect(ok.calls).toContain(`--commit ${SHA}`);
    for (const state of ["completed failure", "completed cancelled"]) expect(run(["ci"], { FAKE_CI: state }).code).toBe(1);
    expect(run(["ci"], { FAKE_CI: "in_progress " }).code).toBe(1);
  });

  it("publish: pushes the scanned image named by its commit, and hands on its digest", () => {
    const r = run(["publish", image]);
    expect(r.code, r.log).toBe(0);
    expect(r.calls).toContain(`docker push --quiet ${ACCOUNT}.dkr.ecr.us-east-2.amazonaws.com/insurance-app-engine:0123456789ab`);
    expect(r.output).toBe(`digest=${DIGEST}\n`);
    expect(r.log).not.toMatch(/111122223333|private-password/);
  });

  it("publish: refuses any other file, and never replaces a published version", () => {
    const other = run(["publish", image], { IMAGE_SHA256: "b".repeat(64) });
    expect(other.code).toBe(1);
    expect(other.calls).not.toMatch(/docker|ecr/);
    writeFileSync(pushed, "");
    writeFileSync(calls, "");
    const again = run(["publish", image]);
    expect(again.code).toBe(0);
    expect(again.calls).not.toContain("docker push");
    expect(again.output).toBe(`digest=${DIGEST}\n`);
  });

  it("deploy: wakes the one server, deploys this commit by digest, and checks HTTPS from outside", () => {
    const r = run(["deploy"]);
    expect(r.code, r.log).toBe(0);
    expect(r.calls.indexOf("ec2 start-instances")).toBeLessThan(r.calls.indexOf("ssm send-command"));
    expect(r.calls).toContain(`checkout --quiet --detach ${SHA}`);
    expect(r.calls).toContain(`ENGINE_PUBLIC_HOST=engine.example.com ENGINE_WEB_URL=https://site.example.app bash /opt/insurance-app/repo/infra/engine-vps/deploy.sh ${SHA} ${DIGEST}`);
    expect(r.calls).toContain("https://engine.example.com/health");
    expect(r.log).toContain("deploy: healthy");
    expect(r.log).not.toMatch(/private-value|111122223333/);
  });

  it("deploy: a failed deploy fails the run", () => {
    const r = run(["deploy"], { FAKE_STATE: "Failed" });
    expect(r.code).toBe(1);
    expect(r.calls).not.toContain("curl");
    expect(run(["deploy"], { FAKE_CURL: "22" }).code).toBe(1);
    expect(run(["deploy"], { FAKE_PING: "None" }).calls).not.toMatch(/send-command[\s\S]*send-command[\s\S]*send-command/);
  });

  it("deploy: nothing unusual can reach the server's shell, and there must be exactly one server", () => {
    const bad: Record<string, string>[] = [
      { ENGINE_PUBLIC_HOST: "x.example.com;reboot" },
      { ENGINE_WEB_URL: "https://a.example$(reboot)" },
      { ENGINE_WEB_URL: "http://a.example" },
      { IMAGE_DIGEST: "latest" },
      { GITHUB_SHA: "main" },
      { FAKE_IDS: "" },
      { FAKE_IDS: "i-0a\ti-0b" },
    ];
    for (const env of bad) {
      writeFileSync(calls, "");
      const r = run(["deploy"], env);
      expect(r.code, JSON.stringify(env)).toBe(1);
      expect(r.calls).not.toMatch(/start-instances|send-command/);
    }
  });
});
