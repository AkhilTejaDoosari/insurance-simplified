// The live engine on one AWS server (infra/engine-vps, 002 T009). Static checks on the compose
// file (only allow-listed variables reach a container; never the free test providers' keys,
// D-045; no published engine port; read-only root; ledgers on the state volume; logs to
// CloudWatch), then deploy.sh against a fake docker and aws in a throw-away git repository
// (fake-engine-server.ts): refusals before anything is touched, a pull by digest, keys in
// memory only, a recorded release, and a full way back when the new version fails.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DIGEST1, DIGEST2, FakeServer, KEYS, breathe, img, leaks } from "./fake-engine-server";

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
    names.delete("ENGINE_IMAGE"); // set by boot.sh and deploy.sh, not by the owner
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
    expect(caddy).toMatch(/image: caddy:[\d.]+-alpine@sha256:[0-9a-f]{64}/);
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

  it("passes the monthly cap wherever the daily one goes", () => {
    const files = ["docker-compose.yml", ".env.example", "live.settings", "providers/direct.env.example", "providers/kodekey-evaluation.env.example"];
    for (const f of files) {
      const text = readFileSync(path.join(DIR, f), "utf8");
      expect(text, f).toMatch(/\bENGINE_SPEND_CAP_USD\b/);
      expect(text, f).toMatch(/\bENGINE_MONTHLY_SPEND_CAP_USD\b/);
    }
    expect(code).toContain("${ENGINE_MONTHLY_SPEND_CAP_USD:-}");
  });

  it("never builds or fetches the engine image by itself", () => {
    expect(code).not.toMatch(/build:/);
    expect(code.match(/image: \$\{ENGINE_IMAGE:\?/g)?.length).toBe(2);
    expect(code.match(/pull_policy: never/g)?.length).toBe(2);
  });

  it("sends every container's log to its CloudWatch group, which it never creates", () => {
    const groups = { "state-init": "engine", engine: "engine", worker: "worker", caddy: "caddy" };
    for (const [name, group] of Object.entries(groups)) {
      const block = service(name);
      expect(block, name).toMatch(/driver: awslogs/);
      expect(block, name).toContain(`awslogs-group: /insurance-app/${group}\n`);
      expect(block, name).toMatch(/awslogs-region: us-east-2/);
      expect(block, name).toMatch(/awslogs-create-group: "false"/);
      expect(block, name).toMatch(/mode: non-blocking/);
    }
    expect(code).not.toMatch(/json-file/);
  });

  it("Caddy writes no access log and no log line that carries a request", () => {
    const caddy = readFileSync(path.join(DIR, "Caddyfile"), "utf8").replace(/#.*$/gm, "");
    expect(caddy.match(/\blog\b/g)?.length).toBe(2); // "log default" and the name http.log
    expect(caddy).toMatch(/exclude http\.log http\.handlers http\.stdlib/);
  });
});

describe("live.settings (committed, not secret)", () => {
  const settings = readFileSync(path.join(DIR, "live.settings"), "utf8");
  const values = new Map(
    settings
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)] as const),
  );

  it("has only names the compose file knows, and never a key", () => {
    for (const name of values.keys()) {
      expect(example, name).toMatch(new RegExp(`^${name}=$`, "m"));
      expect(name).not.toMatch(/(_KEY|_TOKEN|_SECRET|_PASSWORD)$/);
      expect(FORBIDDEN).not.toContain(name);
    }
  });

  it("leaves the retention review to the owner: no AI model runs until it is filled in", () => {
    expect(settings).toMatch(/ONLY THE OWNER fills this in[\s\S]*\nENGINE_CLOUD_RETENTION_REVIEWED=/);
    // after the owner's review this may be these two names, and nothing else
    expect(["", "anthropic,gemini_paid"]).toContain(values.get("ENGINE_CLOUD_RETENTION_REVIEWED"));
  });

  it("pins the models, prices and light mode, and turns HTTPS on", () => {
    expect(values.get("ENGINE_ANTHROPIC_MODEL")).toBe("claude-haiku-5-5");
    expect(values.get("ENGINE_GEMINI_PAID_MODEL")).toBe("gemini-3.8-flash");
    expect(values.get("ENGINE_LIGHT_MODE")).toBe("1");
    expect(values.get("COMPOSE_PROFILES")).toBe("tls");
    for (const n of ["ANTHROPIC_IN", "ANTHROPIC_OUT", "GEMINI_PAID_IN", "GEMINI_PAID_OUT"]) {
      expect(Number(values.get(`ENGINE_PRICE_${n}`)), n).toBeGreaterThan(0);
    }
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

// ---------------------------------------------------------------- deploy.sh, fake docker and aws
let server: FakeServer;
afterEach(async () => {
  server?.close();
  await breathe();
});
const vps = () => path.join(server.repo, "infra/engine-vps");
const release = () => server.read("state/release").split("\n")[0];
/** The calls that change what runs. */
const changes = (calls: string) => calls.split("\n").filter((l) => / (up|down|rm|pull|login|tag) /.test(l));
/** Change live.settings in a new commit; returns its hash. */
function withSettings(extra: string): string {
  server.checkout(server.sha1);
  writeFileSync(path.join(vps(), "live.settings"), `${readFileSync(path.join(vps(), "live.settings"), "utf8")}${extra}`);
  server.git("commit", "-qam", "settings");
  return server.head();
}

describe("deploy.sh (fake docker and aws)", { timeout: 90_000 }, () => {
  it("refuses before touching docker: bad commit, digest, host or address", () => {
    server = new FakeServer();
    const ok = { ENGINE_PUBLIC_HOST: "engine.example.org", ENGINE_WEB_URL: "https://site.example.org" };
    const bad: [string[], Record<string, string>][] = [
      ...["", "xyz", "abc;rm", "abc12", server.sha1.slice(0, 12), `${server.sha1}0`].map((c): [string[], typeof ok] => [[c, DIGEST1], ok]),
      ...["", "latest", "sha256:12", `${DIGEST1};id`, `sha512:${"1".repeat(64)}`].map((d): [string[], typeof ok] => [[server.sha1, d], ok]),
      [[server.sha1], ok],
      ...["", "engine", "engine.example.org/x", "a b.org", "engine.example.org\nX=1", "$(id).org"].map(
        (h): [string[], typeof ok] => [[server.sha1, DIGEST1], { ...ok, ENGINE_PUBLIC_HOST: h }],
      ),
      ...["", "http://site.example.org", "https://site.example.org/path", "https://u:p@site.example.org", "https://a.org\nX=1"].map(
        (u): [string[], typeof ok] => [[server.sha1, DIGEST1], { ...ok, ENGINE_WEB_URL: u }],
      ),
    ];
    server.checkout(server.sha1);
    for (const [args, env] of bad) {
      const r = server.sh("deploy.sh", args, env);
      expect(r.status, JSON.stringify([args, env])).not.toBe(0);
      expect(r.calls).toBe("");
    }
  });

  it("refuses files of another commit, and an .env on the server's disk", () => {
    server = new FakeServer();
    server.checkout(server.sha2);
    const other = server.sh("deploy.sh", [server.sha1, DIGEST1], {
      ENGINE_PUBLIC_HOST: "engine.example.org",
      ENGINE_WEB_URL: "https://site.example.org",
    });
    expect(other.status).not.toBe(0);
    expect(other.out).toContain("check it out first");
    expect(other.calls).toBe("");
    writeFileSync(path.join(vps(), ".env"), "ENGINE_SERVICE_TOKEN=zz-value-zz\n");
    const env = server.deploy(server.sha1, DIGEST1, [img(server.sha1)]);
    expect(env.status).not.toBe(0);
    expect(env.out).toContain("keys never stay on this disk");
    expect(env.out).not.toContain("zz-value-zz");
    expect(env.calls).toBe("");
  });

  it("refuses forbidden names and keys in the settings, before touching docker", () => {
    server = new FakeServer();
    for (const name of [...FORBIDDEN, "ENGINE_ANTHROPIC_API_KEY", "ENGINE_SERVICE_TOKEN"]) {
      const sha = withSettings(`${name}=zz-value-zz\n`);
      const r = server.deploy(sha, DIGEST1, [img(sha)]);
      expect(r.status, name).not.toBe(0);
      expect(r.out).toContain(name);
      expect(r.out).not.toContain("zz-value-zz"); // names only, never a value
      expect(r.calls).toBe("");
    }
    // a forbidden name left empty is fine
    const sha = withSettings("GROQ_API_KEY=\n");
    expect(server.deploy(sha, DIGEST1, [img(sha)]).status).toBe(0);
  });

  it("refuses the KodeKey gateway for user uploads (owner #44: KodeKey is for evaluation only)", () => {
    server = new FakeServer();
    for (const name of ["ENGINE_ANTHROPIC_BASE_URL", "ENGINE_OPENAI_BASE_URL"]) {
      for (const host of ["https://api.ai.kodekloud.example/v1", "https://KodeKey.example/anthropic"]) {
        const sha = withSettings(`${name}=${host}\nENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved\n`);
        const r = server.deploy(sha, DIGEST1, [img(sha)]);
        expect(r.status, `${name} ${host}`).not.toBe(0);
        expect(r.out).toContain(name);
        expect(r.out).toContain("evaluation only");
        expect(r.out).not.toContain(host); // names only, never a value
        expect(r.calls).toBe("");
      }
    }
    // an evaluation deployment (user documents not approved for the cloud) may use it
    const evaluation = withSettings("ENGINE_ANTHROPIC_BASE_URL=https://api.ai.kodekloud.example/v1\nENGINE_CLOUD_CUSTOMER_DOCUMENTS=\n");
    expect(server.deploy(evaluation, DIGEST1, [img(evaluation)]).status).toBe(0);
    // direct provider accounts (base URLs empty = the providers' own hosts) with user uploads
    const direct = withSettings("ENGINE_ANTHROPIC_BASE_URL=\nENGINE_OPENAI_BASE_URL=\nENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved\n");
    expect(server.deploy(direct, DIGEST1, [img(direct)]).status).toBe(0);
  });

  it("refuses to start while a key is missing, empty, damaged or the placeholder; names only", () => {
    server = new FakeServer();
    for (const name of Object.keys(KEYS) as (keyof typeof KEYS)[]) {
      for (const value of [null, "", "PLACEHOLDER", "zz bad", "zz'bad", "zz\nbad"]) {
        if (value === null) server.remove(`params/${name}`);
        else server.write(`params/${name}`, `${value}\n`);
        const r = server.deploy(server.sha1, DIGEST1, [img(server.sha1)]);
        expect(r.status, `${name} ${value}`).not.toBe(0);
        expect(r.out).toContain(name);
        expect(r.out).not.toContain("bad");
        expect(leaks(server, r.out)).toEqual([]);
        expect(r.calls).toBe("");
        expect(server.has("run/keys.env") || server.has("run/keys.env.new")).toBe(false);
      }
      server.write(`params/${name}`, `${KEYS[name]}\n`);
    }
  });

  it("pulls by digest, names the image by commit, waits for /health and records the release", () => {
    server = new FakeServer();
    const r = server.deploy(server.sha1, DIGEST1, [img(server.sha1)]);
    expect(r.status, r.out).toBe(0);
    const registry = "123456789012.dkr.ecr.us-east-2.amazonaws.com";
    expect(r.calls).toContain(`login --username AWS --password-stdin ${registry}`);
    expect(r.calls).toContain(`pull --quiet ${registry}/insurance-app-engine@${DIGEST1}`);
    expect(r.calls).not.toMatch(/ build /);
    expect(r.calls).toContain(`ENGINE_IMAGE=${img(server.sha1)} compose`);
    expect(r.calls).toMatch(/exec -T engine python -c .*\/health/);
    expect(release()).toBe(`${server.sha1} ${DIGEST1}`);
    expect(server.read("state/host.env")).toBe("ENGINE_PUBLIC_HOST=engine.example.org\nENGINE_WEB_URL=https://site.example.org\n");
    expect(server.read("units/insurance-engine.service")).toContain("boot.sh start");
  });

  it("keeps the keys in one private file in memory, and out of every output and command line", () => {
    server = new FakeServer();
    const r = server.deploy(server.sha1, DIGEST1, [img(server.sha1)], { ENGINE_SPEND_CAP_USD: "999", ENGINE_SERVICE_TOKEN: "zz-shell" });
    expect(r.status).toBe(0);
    expect(leaks(server, r.out)).toEqual([]);
    // single quotes: Compose takes a dollar sign as it is
    expect(server.read("keys-at-start")).toBe(Object.entries(KEYS).map(([n, v]) => `${n}='${v}'\n`).join(""));
    expect(statSync(path.join(server.run, "keys.env")).mode & 0o777).toBe(0o600);
    expect(server.read("run/keys.env")).not.toContain("zz-shell");
    const up = r.calls.split("\n").find((l) => l.includes(" up -d "))!;
    const files = [...up.matchAll(/--env-file (\S+)/g)].map((m) => m[1]);
    expect(files.map((f) => path.basename(f))).toEqual(["live.settings", "host.env.next", "keys.env"]);
    expect(files[2].startsWith(server.run)).toBe(true);
    for (const f of readdirSync(DIR).filter((n) => n.endsWith(".sh"))) {
      const script = readFileSync(path.join(DIR, f), "utf8").replace(/^\s*#.*$/gm, "");
      expect(script, f).not.toMatch(/set -[a-z]*x|compose .*\bconfig\b/);
    }
  });

  it("never lets the registry swap the image: another commit's image and a failed pull are refused", () => {
    server = new FakeServer();
    server.write("revision", `${server.sha2}\n`);
    const swapped = server.deploy(server.sha1, DIGEST1, [img(server.sha1)]);
    expect(swapped.status).not.toBe(0);
    expect(swapped.out).toContain("another commit");
    server.write("revision", `${server.sha1}\n`);
    server.write("no-pull", "");
    const failed = server.deploy(server.sha1, DIGEST1, [img(server.sha1)]);
    expect(failed.status).not.toBe(0);
    expect(`${swapped.calls}${failed.calls}`).not.toMatch(/ up -d /);
    server.remove("no-pull");
    expect(server.deploy(server.sha1, DIGEST1, [img(server.sha1)]).status).toBe(0);
  });

  it("adds existing-caddy.yml to every start only when the settings name ENGINE_CADDY_NETWORK", () => {
    server = new FakeServer();
    const plain = server.deploy(server.sha1, DIGEST1, [img(server.sha1)]);
    expect(plain.status).toBe(0);
    expect(plain.calls).not.toContain("existing-caddy.yml");
    const sha = withSettings("ENGINE_CADDY_NETWORK=proxy-net\n");
    const viaCaddy = server.deploy(sha, DIGEST2, [img(sha)]);
    expect(viaCaddy.status).toBe(0);
    const composeCalls = viaCaddy.calls.split("\n").filter((l) => / compose /.test(l) && !/ down /.test(l));
    expect(composeCalls.length).toBeGreaterThan(0);
    for (const l of composeCalls) expect(l).toContain("existing-caddy.yml");
    expect(viaCaddy.out).not.toContain("proxy-net"); // names only, never a value
  });

  it("rolls back to the previous image, files, units and host names when the new one never answers /health", () => {
    server = new FakeServer();
    expect(server.deploy(server.sha1, DIGEST1, [img(server.sha1)]).status).toBe(0);
    const r = server.deploy(server.sha2, DIGEST2, [img(server.sha1)], { ENGINE_PUBLIC_HOST: "new.example.org" }); // the new image is unhealthy
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`rolling back to ${img(server.sha1)}`);
    expect(r.out).toContain("rolled back");
    const ups = r.calls.split("\n").filter((l) => / up -d /.test(l));
    expect(ups.map((l) => l.split(" ")[0])).toEqual([`ENGINE_IMAGE=${img(server.sha2)}`, `ENGINE_IMAGE=${img(server.sha1)}`]);
    expect(release()).toBe(`${server.sha1} ${DIGEST1}`); // unchanged
    expect(server.head()).toBe(server.sha1);
    expect(server.read("state/host.env")).toContain("engine.example.org");
    expect(server.has("state/host.env.next")).toBe(false);
    expect(server.has("units/insurance-second.service")).toBe(false); // version two's own unit is gone
    expect(server.has("units/insurance-engine.service")).toBe(true);
  });

  it("a refusal before the switch leaves the running version alone and its files in place", () => {
    server = new FakeServer();
    expect(server.deploy(server.sha1, DIGEST1, [img(server.sha1)]).status).toBe(0);
    server.write("params/ENGINE_SERVICE_TOKEN", "PLACEHOLDER\n");
    const r = server.deploy(server.sha2, DIGEST2, [img(server.sha2)]);
    expect(r.status).not.toBe(0);
    expect(changes(r.calls)).toEqual([]);
    expect(server.has("containers")).toBe(true);
    expect(server.head()).toBe(server.sha1);
    expect(server.has("run/keys.env")).toBe(true); // still the running version's
  });

  it("a first version that fails leaves no container and no release", () => {
    server = new FakeServer();
    const r = server.deploy(server.sha1, DIGEST1, []);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain("no previous image to roll back to");
    expect(server.has("containers")).toBe(false);
    expect(release()).toBe("");
  });

  it("removes old containers before new ones start, keeps every volume, and holds the locks", () => {
    server = new FakeServer();
    expect(server.deploy(server.sha1, DIGEST1, [img(server.sha1)]).status).toBe(0);
    server.write("signs/job.lock", "");
    const r = server.deploy(server.sha2, DIGEST2, [img(server.sha2)]);
    expect(r.status, r.out).toBe(0);
    const order = r.calls.split("\n").filter((l) => / (down|up) /.test(l)).map((l) => l.match(/ (down|up) /)![1]);
    expect(order).toEqual(["down", "up"]);
    expect(r.calls).not.toMatch(/ down .*(-v|--volumes)\b|volume rm|prune/);
    expect(server.read("flock-calls")).toBe("-w 600 9\n-w 300 8\n"); // no other deploy; a read may end first
    expect(server.read("state/release")).toBe(`${server.sha2} ${DIGEST2}\n${server.sha1} ${DIGEST1}\n`);
  });

  it("ships executable and shellcheck-clean (when shellcheck is installed)", () => {
    const scripts = readdirSync(DIR).filter((f) => f.endsWith(".sh") && f !== "lib.sh"); // lib.sh is only read by the others
    expect(scripts).toContain("deploy.sh");
    for (const f of scripts) expect(statSync(path.join(DIR, f)).mode & 0o111, f).not.toBe(0);
    const sc = spawnSync("shellcheck", [...scripts, "lib.sh"].map((f) => path.join(DIR, f)), { encoding: "utf8" });
    if (sc.error) return; // not installed here: SKIPPED in effect
    expect(sc.status, sc.stdout).toBe(0);
  });
});
