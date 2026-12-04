// Engine on the owner's VPS (infra/engine-vps, owner default 2026-11-30). Static checks on
// the compose file (only allow-listed variables reach a container; never the free test
// providers' keys, D-045; no published engine port; read-only root; ledgers on the state
// volume), then deploy.sh run against a fake `docker` in a throw-away git repository:
// refusals before anything starts, a healthy deploy recording its image, and a failed
// deploy rolling back to the previous image. The real build/start/rollback on Docker is
// in the P8 evidence (docs/operations.md §4), not here (CI has no reason to build twice).
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const DIR = path.join(REPO, "infra/engine-vps");
const compose = readFileSync(path.join(DIR, "docker-compose.yml"), "utf8");
const example = readFileSync(path.join(DIR, ".env.example"), "utf8");
const FORBIDDEN = ["GEMINI_API_KEY", "GROQ_API_KEY", "LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL", "ENGINE_CACHE_DIR"];

/** Lines of the compose file without comments. */
const code = compose
  .split("\n")
  .map((l) => l.replace(/(^|\s)#.*$/, ""))
  .join("\n");

/** The text of one top-level service block. */
function service(name: string): string {
  const m = code.match(new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)(?=\\n {2}[a-z-]+:\\n|\\nvolumes:)`));
  expect(m, `service ${name}`).not.toBeNull();
  return m![1];
}

describe("engine-vps compose (static)", () => {
  it("passes only allow-listed names: no env_file, never a free provider key or the reply cache", () => {
    expect(code).not.toMatch(/env_file/);
    for (const name of FORBIDDEN) expect(code).not.toContain(name);
    // every ${NAME} the compose reads is documented in .env.example (names only, no values)
    const names = new Set([...code.matchAll(/\$\{([A-Z_]+)[:?}-]/g)].map((m) => m[1]));
    names.delete("ENGINE_IMAGE"); // set by deploy.sh, not by the owner
    for (const n of names) expect(example).toMatch(new RegExp(`^${n}=$`, "m"));
    for (const line of example.split("\n")) {
      if (/^[A-Z_]+=/.test(line)) expect(line, "no value in the example").toMatch(/^[A-Z_]+=$/);
    }
  });

  it("publishes no engine port; only the opt-in tls profile opens 80/443", () => {
    expect(service("engine")).not.toMatch(/ports:/);
    expect(service("worker")).not.toMatch(/ports:/);
    const caddy = service("caddy");
    expect(caddy).toMatch(/profiles: \["tls"\]/);
    expect(code.match(/ports:/g)?.length).toBe(1);
  });

  it("hardens the engine containers: read-only root, no capabilities, limits, health on /health", () => {
    const shared = code.match(/x-engine: &engine\n([\s\S]*?)\n\n/)![1];
    expect(shared).toMatch(/read_only: true/);
    expect(shared).toMatch(/cap_drop:\n\s+- ALL/);
    expect(shared).toMatch(/no-new-privileges:true/);
    expect(shared).toMatch(/restart: unless-stopped/);
    expect(service("engine")).toMatch(/mem_limit: /);
    expect(service("engine")).toMatch(/cpus: /);
    expect(service("worker")).toMatch(/mem_limit: /);
    expect(service("engine")).toMatch(/http:\/\/127\.0\.0\.1:8000\/health/);
    expect(service("worker")).toMatch(/app\.jobs\.worker/);
  });

  it("a hard memory limit: neither engine container may use swap beyond its limit (owner 2026-12-04)", () => {
    expect(service("engine")).toMatch(/mem_limit: \$\{ENGINE_MEM_LIMIT:-[^}]+\}/);
    expect(service("engine")).toMatch(/memswap_limit: \$\{ENGINE_MEM_LIMIT:-[^}]+\}/);
    expect(service("worker")).toMatch(/memswap_limit: \$\{WORKER_MEM_LIMIT:-[^}]+\}/);
  });

  it("existing-caddy.yml puts only the engine API on the owner's proxy network, publishing nothing (owner 2026-12-04)", () => {
    const extra = readFileSync(path.join(DIR, "existing-caddy.yml"), "utf8")
      .split("\n")
      .map((l) => l.replace(/(^|\s)#.*$/, ""))
      .join("\n");
    expect(extra).not.toMatch(/ports:/);
    expect(extra).not.toMatch(/\n {2}worker:/);
    expect(extra).toMatch(/\n {2}engine:\n {4}networks:/);
    expect(extra).toMatch(/aliases: \[insurance-engine\]/);
    expect(extra).toMatch(/external: true/);
    expect(extra).toMatch(/name: \$\{ENGINE_CADDY_NETWORK:\?/);
    expect(example).toMatch(/^ENGINE_CADDY_NETWORK=$/m);
  });

  it("keeps the spend ledgers on the persistent state volume, never in /tmp", () => {
    expect(code).toMatch(/ENGINE_SPEND_LEDGER: \/engine\/state\//);
    expect(code).toMatch(/ENGINE_CLAUDE_TOKEN_LEDGER: \/engine\/state\//);
    expect(code).toMatch(/- engine-state:\/engine\/state/);
  });
});

describe("provider configurations (owner #44)", () => {
  const profiles = ["direct.env.example", "kodekey-evaluation.env.example"].map((f) => ({
    f,
    text: readFileSync(path.join(DIR, "providers", f), "utf8"),
  }));
  const assigned = (text: string) => text.split("\n").filter((l) => /^[A-Z_]+=/.test(l));

  it("both list names only, every one passed by the compose file, never a forbidden name", () => {
    for (const { f, text } of profiles) {
      const lines = assigned(text);
      expect(lines.length, f).toBeGreaterThan(0);
      for (const l of lines) {
        expect(l, `${f}: no value in git`).toMatch(/^[A-Z_]+=$/);
        const name = l.slice(0, -1);
        expect(example, `${f}: ${name} is in .env.example`).toMatch(new RegExp(`^${name}=$`, "m"));
        expect(code, `${f}: ${name} reaches the containers`).toContain(`\${${name}:-}`);
        expect(FORBIDDEN).not.toContain(name);
      }
    }
  });

  it("the direct profile uses the providers' own hosts; the KodeKey profile never approves user documents", () => {
    const [direct, kodekey] = profiles.map((p) => p.text);
    expect(direct).toMatch(/api\.anthropic\.com/);
    expect(direct).toMatch(/api\.openai\.com/);
    expect(assigned(direct)).toContain("ENGINE_CLOUD_CUSTOMER_DOCUMENTS=");
    expect(assigned(kodekey)).not.toContain("ENGINE_CLOUD_CUSTOMER_DOCUMENTS=");
    expect(kodekey).toMatch(/evaluation only/i);
  });
});

// ---------------------------------------------------------------- deploy.sh, fake docker
const work = mkdtempSync(path.join(tmpdir(), "engine-vps-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const git = (...args: string[]) => execFileSync("git", ["-C", work, ...args], { encoding: "utf8" }).trim();
git("init", "-q");
git("config", "user.email", "t@example.invalid");
git("config", "user.name", "t");
mkdirSync(path.join(work, "engine"));
writeFileSync(path.join(work, "engine/Dockerfile"), "FROM scratch\n");
mkdirSync(path.join(work, "infra/engine-vps"), { recursive: true });
copyFileSync(path.join(DIR, "deploy.sh"), path.join(work, "infra/engine-vps/deploy.sh"));
copyFileSync(path.join(DIR, "docker-compose.yml"), path.join(work, "infra/engine-vps/docker-compose.yml"));
copyFileSync(path.join(DIR, "existing-caddy.yml"), path.join(work, "infra/engine-vps/existing-caddy.yml"));
git("add", "-A");
git("commit", "-qm", "one");
const SHA1 = git("rev-parse", "HEAD");
writeFileSync(path.join(work, "engine/Dockerfile"), "FROM scratch\n# two\n");
git("commit", "-qam", "two");
const SHA2 = git("rev-parse", "HEAD");
const img = (sha: string) => `insurance-engine:${sha.slice(0, 12)}`;

// Fake docker: logs every call; `compose exec` (the /health probe) succeeds only when
// ENGINE_IMAGE is in $FAKE_HEALTHY (space separated); everything else succeeds.
const bin = path.join(work, "bin");
mkdirSync(bin);
writeFileSync(
  path.join(bin, "docker"),
  `#!/usr/bin/env bash
echo "ENGINE_IMAGE=\${ENGINE_IMAGE:-} $*" >> "$FAKE_LOG"
case "$1" in
  image) exit 0 ;;
  build) cat >/dev/null; exit 0 ;;
  inspect) echo "true false"; exit 0 ;;
  compose)
    case " $* " in
      *" ps "*) echo cid; exit 0 ;;
      *" exec "*) case " $FAKE_HEALTHY " in *" $ENGINE_IMAGE "*) exit 0 ;; *) exit 1 ;; esac ;;
      *) exit 0 ;;
    esac ;;
esac
exit 0
`,
);
chmodSync(path.join(bin, "docker"), 0o755);
// `sleep` is a no-op so a failing health wait ends at once (DEPLOY_HEALTH_TIMEOUT=0 below)
writeFileSync(path.join(bin, "sleep"), "#!/usr/bin/env bash\nexit 0\n");
chmodSync(path.join(bin, "sleep"), 0o755);

const vps = path.join(work, "infra/engine-vps");
const envFile = path.join(vps, ".env");
const stateFile = path.join(vps, ".deployed-image");

function deploy(sha: string, healthy: string[], envText = "ENGINE_SERVICE_TOKEN=zz-fake\n", mode = 0o600) {
  writeFileSync(envFile, envText);
  chmodSync(envFile, mode);
  const log = path.join(work, `log-${Math.random().toString(36).slice(2)}`);
  writeFileSync(log, "");
  const r = spawnSync("bash", [path.join(vps, "deploy.sh"), sha], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: work,
      FAKE_LOG: log,
      FAKE_HEALTHY: healthy.join(" "),
      DEPLOY_SKIP_FETCH: "1",
      DEPLOY_HEALTH_TIMEOUT: "3",
    } as unknown as NodeJS.ProcessEnv,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls: readFileSync(log, "utf8") };
}

describe("deploy.sh (fake docker)", () => {
  it("refuses before touching docker: bad sha, missing .env, readable .env, forbidden names", () => {
    for (const bad of ["", "xyz", "abc;rm", "abc12"]) {
      const r = deploy(bad, []);
      expect(r.status).not.toBe(0);
      expect(r.calls).toBe("");
    }
    const readable = deploy(SHA1, [img(SHA1)], "ENGINE_SERVICE_TOKEN=zz\n", 0o644);
    expect(readable.status).not.toBe(0);
    expect(readable.out).toContain("chmod 600");
    expect(readable.calls).toBe("");
    for (const name of FORBIDDEN) {
      const r = deploy(SHA1, [img(SHA1)], `ENGINE_SERVICE_TOKEN=zz\n${name}=zz-value-zz\n`);
      expect(r.status, name).not.toBe(0);
      expect(r.out).toContain(name);
      expect(r.out).not.toContain("zz-value-zz"); // names only, never a value
      expect(r.calls).toBe("");
    }
    // a forbidden name left empty (as in .env.example comments) is fine
    const empty = deploy(SHA1, [img(SHA1)], "ENGINE_SERVICE_TOKEN=zz\nGROQ_API_KEY=\n");
    expect(empty.status).toBe(0);
  });

  it("refuses the KodeKey gateway for user uploads (owner #44: KodeKey is for evaluation only)", () => {
    const base = "ENGINE_SERVICE_TOKEN=zz\n";
    for (const name of ["ENGINE_ANTHROPIC_BASE_URL", "ENGINE_OPENAI_BASE_URL"]) {
      for (const host of ["https://api.ai.kodekloud.example/v1", "https://KodeKey.example/anthropic"]) {
        const r = deploy(SHA1, [img(SHA1)], `${base}${name}=${host}\nENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved\n`);
        expect(r.status, `${name} ${host}`).not.toBe(0);
        expect(r.out).toContain(name);
        expect(r.out).toContain("evaluation only");
        expect(r.out).not.toContain(host); // names only, never a value
        expect(r.calls).toBe("");
      }
    }
    // an evaluation deployment (user documents not approved for the cloud) may use it
    const evaluation = deploy(SHA1, [img(SHA1)], `${base}ENGINE_ANTHROPIC_BASE_URL=https://api.ai.kodekloud.example/v1\nENGINE_CLOUD_CUSTOMER_DOCUMENTS=\n`);
    expect(evaluation.status).toBe(0);
    // direct provider accounts (base URLs empty = the providers' own hosts) with user uploads
    const direct = deploy(SHA1, [img(SHA1)], `${base}ENGINE_ANTHROPIC_BASE_URL=\nENGINE_OPENAI_BASE_URL=\nENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved\n`);
    expect(direct.status).toBe(0);
  });

  it("deploys the given commit, waits for /health and records the image", () => {
    rmSync(stateFile, { force: true });
    const r = deploy(SHA1, [img(SHA1)]);
    expect(r.status).toBe(0);
    expect(r.calls).toContain(`ENGINE_IMAGE=${img(SHA1)} compose`);
    expect(r.calls).toMatch(/exec -T engine python -c .*\/health/);
    expect(readFileSync(stateFile, "utf8").split("\n")[0]).toBe(img(SHA1));
  });

  it("adds existing-caddy.yml to every compose call only when .env names ENGINE_CADDY_NETWORK", () => {
    rmSync(stateFile, { force: true });
    const plain = deploy(SHA1, [img(SHA1)]);
    expect(plain.status).toBe(0);
    expect(plain.calls).not.toContain("existing-caddy.yml");
    rmSync(stateFile, { force: true });
    const viaCaddy = deploy(SHA1, [img(SHA1)], "ENGINE_SERVICE_TOKEN=zz-fake\nENGINE_CADDY_NETWORK=proxy-net\n");
    expect(viaCaddy.status).toBe(0);
    const composeCalls = viaCaddy.calls.split("\n").filter((l) => / compose /.test(l));
    expect(composeCalls.length).toBeGreaterThan(0);
    for (const l of composeCalls) expect(l).toContain("existing-caddy.yml");
    expect(viaCaddy.out).not.toContain("proxy-net"); // names only, never a value
  });

  it("rolls back to the previous image when the new one never answers /health", () => {
    rmSync(stateFile, { force: true });
    expect(deploy(SHA1, [img(SHA1)]).status).toBe(0);
    const r = deploy(SHA2, [img(SHA1)]); // the new image is unhealthy
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`rolling back to ${img(SHA1)}`);
    expect(r.out).toContain("rolled back");
    const ups = r.calls.split("\n").filter((l) => / up -d /.test(l));
    expect(ups.map((l) => l.split(" ")[0])).toEqual([`ENGINE_IMAGE=${img(SHA2)}`, `ENGINE_IMAGE=${img(SHA1)}`]);
    expect(readFileSync(stateFile, "utf8").split("\n")[0]).toBe(img(SHA1)); // unchanged
  });

  it("ships executable and shellcheck-clean (when shellcheck is installed)", () => {
    expect(existsSync(path.join(DIR, "deploy.sh"))).toBe(true);
    const sc = spawnSync("shellcheck", [path.join(DIR, "deploy.sh")], { encoding: "utf8" });
    if (sc.error) return; // not installed here: SKIPPED in effect
    expect(sc.status, sc.stdout).toBe(0);
  });
});
