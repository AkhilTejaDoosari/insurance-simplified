// A new website version (002 T047; FR-020, FR-021, D-148, D-149): static checks on web-release.yml and
// its AWS role, then infra/ops/web-release.sh with fake aws and curl on PATH. Not proven here: AWS itself.
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(path.join(REPO, p), "utf8");
const code = read(".github/workflows/web-release.yml").replace(/^\s*#.*$/gm, "");
function job(name: string): string {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z]+:\\n|(?![\\s\\S]))`, "m").exec(code);
  expect(m, `job ${name}`).not.toBeNull();
  return m![1];
}
const SECRETS = ["ENGINE_SERVICE_TOKEN", "CRON_SECRET", "OPS_COUNTER_KEY_SALT"];
const settings = Object.fromEntries([...read("infra/ops/web.settings").matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => [m[1], m[2]]));

describe("web-release.yml", () => {
  it("only the job behind the production environment gets an identity or a site secret, and only the website's role", () => {
    expect(job("release")).toMatch(/^    environment: production$/m);
    expect(code.match(/role-to-assume: \S.*$/gm)).toHaveLength(1);
    expect(job("release")).toContain("role/insurance-boot-github-web");
    for (const name of ["build", "tests"]) expect(job(name)).not.toMatch(/id-token|environment:|role-to-assume|secrets\./);
  });

  it("stores no AWS key and uses only the secrets it needs", () => {
    expect(code).not.toMatch(/aws-access-key-id|aws-secret-access-key|AWS_ACCESS_KEY|AWS_SECRET/i);
    expect(new Set([...code.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]))).toEqual(new Set(["AWS_ACCOUNT_ID", ...SECRETS]));
    expect(job("release")).toContain("mask-aws-account-id: true");
  });

  it("pins every action to a commit, and takes the build tool from the lock file", () => {
    const uses = [...code.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    expect(code).toContain("npx --no-install adapter-nextjs build");
    expect(code).toMatch(/adapter-nextjs build\n\s+node scripts\/fresh-pages\.mjs\n/); // D-156
    expect(JSON.parse(read("web/package.json")).devDependencies["@aws-amplifygen3/adapter-nextjs"]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("runs for main only, stays off until AWS_WEB_READY, and needs CI before the approval", () => {
    expect(code).toMatch(/^on:\n  push:\n    branches: \[main\]/m);
    expect(code).not.toMatch(/pull_request|workflow_run|repository_dispatch|schedule/);
    expect(job("build")).toContain("if: github.ref == 'refs/heads/main'");
    expect(job("build")).toContain('[ "$READY" = "true" ]');
    for (const name of ["tests", "release"]) expect(job(name)).toContain("if: needs.build.outputs.ready == 'true'");
    expect(job("tests")).toContain("release.sh ci");
    expect(job("release")).toMatch(/needs: \[build, tests\]/);
    expect(job("release")).toContain("SITE_SHA256: ${{ needs.build.outputs.sha256 }}");
  });
});

describe("the website's release role", () => {
  type Statement = { Sid: string; Effect: string; Action?: string | string[]; Resource: string | string[]; Condition?: unknown };
  const policy = (JSON.parse(read("infra/terraform/bootstrap/policies/github-web.json.tftpl")) as { Statement: Statement[] }).Statement;
  const allowed = policy.filter((s) => s.Effect === "Allow").flatMap((s) => [s.Action ?? []].flat());

  it("cannot read the site's data, delete it, make roles or read a stored key", () => {
    for (const a of allowed) expect(a).not.toMatch(/\*|:(Connect|Delete\w*|GetApiKey)$|^(s3|ec2|ssm|sts|kms):/);
    expect(allowed.filter((a) => a.startsWith("iam:"))).toEqual(["iam:PassRole", "iam:PassRole"]); // Amplify's and the timer's
    expect([policy.find((s) => s.Sid === "DenyDataAndKeys")!.Action].flat()).toEqual(expect.arrayContaining(["amplifygen3:Connect", "amplifygen3:Delete*", "ssm:*"]));
  });

  it("hands over only the site's own role, and only to Amplify", () => {
    const pass = policy.find((s) => [s.Action].flat().includes("iam:PassRole"))!;
    expect(pass.Resource).toBe("arn:aws:iam::${account}:role/insurance-app-web");
    expect(pass.Condition).toEqual({ StringEquals: { "iam:PassedToService": "amplifygen3.amazonaws.com" } });
  });

  it("sets one timer, hands its role to EventBridge only, and cannot read the password back", () => {
    const pass = policy.find((s) => s.Sid === "GiveTheTimerRoleToEventsOnly")!;
    expect(pass.Resource).toBe("arn:aws:iam::${account}:role/insurance-boot-timer");
    expect(pass.Condition).toEqual({ StringEquals: { "iam:PassedToService": "events.amazonaws.com" } });
    for (const s of policy.filter((x) => [x.Action].flat().some((a) => /^(events|secretsmanager):/.test(a ?? "")))) {
      for (const r of [s.Resource].flat()) expect(r).toContain("/insurance-app-hourly");
    }
    expect(allowed).not.toContain("secretsmanager:GetSecretValue");
  });

  it("publishes to production of this one app only", () => {
    const deploy = policy.find((s) => [s.Action].flat().includes("amplifygen3:CreateDeployment"))!;
    expect(deploy.Resource).toBe("arn:aws:amplifygen3:us-east-2:${account}:app/insurance-simplified/environment/production");
  });
});

describe("web.settings", () => {
  it("holds the owner's limits, the same as the engine's, and nothing secret", () => {
    const live = read("infra/engine-vps/live.settings");
    const engine = (n: string) => live.match(new RegExp(`^${n}=(.*)$`, "m"))?.[1];
    expect(settings.OPS_DAILY_SPEND_CAP_USD).toBe(engine("ENGINE_SPEND_CAP_USD"));
    expect(settings.OPS_MONTHLY_SPEND_CAP_USD).toBe(engine("ENGINE_MONTHLY_SPEND_CAP_USD"));
    expect(settings.OPS_COST_ENGINE_DOCUMENT_USD).toBe(engine("ENGINE_DOCUMENT_COST_CAP_USD"));
    // D-155: lifted for the test period only; back to "5" before the public release
    expect(settings.OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY).toBe("100");
    for (const n of Object.keys(settings)) expect(n).not.toMatch(/SECRET|TOKEN|SALT|KEY|SUPABASE|NEXT_PUBLIC|^DISPLAY_/);
  });

  it("names only settings the app's own list knows", () => {
    const list = read("infra/web-vercel/production.env.example");
    for (const n of [...Object.keys(settings), ...SECRETS, "S3_BUCKET", "ENGINE_URL"]) expect(list, n).toMatch(new RegExp(`^#? ?${n}\\b`, "m"));
  });
});

describe("web-release.sh", { timeout: 60_000 }, () => {
  const work = mkdtempSync(path.join(tmpdir(), "web-release-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const bin = path.join(work, "bin");
  const web = path.join(work, "web");
  const calls = path.join(work, "calls");
  const stdin = path.join(work, "stdin");
  const site = path.join(work, "site.tar.gz");
  mkdirSync(bin);
  mkdirSync(path.join(web, ".amplify"), { recursive: true });
  const ACCOUNT = "111122223333"; // AWS's documentation account
  const fake = (name: string, body: string) => {
    writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${calls}"\n${body}\n`);
    chmodSync(path.join(bin, name), 0o755);
  };
  fake(
    "aws",
    `case "$1 $2 $3" in
  "amplifygen3 app get") if [ -n "\${FAKE_NO_APP:-}" ] && [ ! -f "${work}/made" ]; then echo "App 'insurance-simplified' not found." >&2; exit 249; fi
    echo "{\\"Backend\\":{\\"Status\\":\\"\${FAKE_DB:-READY}\\"}}";;
  "amplifygen3 var list") echo "{\\"Variables\\":[\${FAKE_VARS:-}]}";;
  "amplifygen3 var set") case "$*" in *--secret*) cat >> "${stdin}";; esac;;
  "amplifygen3 env get") if [ -f "${work}/deployed" ]; then id=newnewnew1; else id="\${FAKE_BEFORE-oldoldold1}"; fi
    echo "{\\"Url\\":\\"https://site.example.app\\",\\"ActiveDeployment\\":{\\"DeploymentId\\":\\"$id\\"}}";;
  "amplifygen3 deploy --env") [ -z "\${FAKE_DEPLOY_FAILS:-}" ] || { echo "(AccessDeniedException) arn:aws:iam::${ACCOUNT}:role/x" >&2; exit 254; }
    touch "${work}/deployed"; echo '{"DeploymentId":"newnewnew1"}';;
  "events describe-connection "*) if [ -n "\${FAKE_NO_TIMER:-}" ] && [ ! -f "${work}/timer" ]; then echo "(ResourceNotFoundException)" >&2; exit 254; fi; case "$*" in *ConnectionArn*) echo arn:connection;; *) echo AUTHORIZED;; esac;;
  "events describe-api-destination "*) [ -z "\${FAKE_NO_TIMER:-}" ] || { echo "(ResourceNotFoundException)" >&2; exit 254; };;
  "events "*-connection*) touch "${work}/timer"; cat "\${4#file://}" >> "${stdin}"; echo arn:connection;;
  "events "*-api-destination*) echo arn:destination;;
  "events put-targets "*) cp "\${6#file://}" "${work}/targets.json"; echo 0;;
  "logs describe-log-groups "*) echo /aws/amplifygen3/insurance-simplified/production/runtime-logs.local;;
esac`,
  );
  fake(
    "curl",
    `case "$*" in
  *amplifygen3.us-east-2.api.aws*) cat >> "${stdin}"; touch "${work}/made"; prev=""; for a in "$@"; do [ "$prev" != --data-binary ] || cp "\${a#@}" "${work}/create.json"; prev="$a"; done; printf 200;;
  *api/ready*) echo "{\\"checks\\":{\\"database\\":\\"checked_hourly\\",\\"storage\\":\\"\${FAKE_STORAGE:-reachable}\\",\\"engine\\":\\"asleep\\"}}";;
  *api/internal/alerts*) cat >> "${stdin}"; printf "\${FAKE_ALERTS:-200}";;
  *) printf "\${FAKE_PAGE:-200}";;
esac`,
  );
  beforeEach(() => {
    writeFileSync(calls, "");
    writeFileSync(stdin, "");
    for (const f of ["made", "deployed", "create.json", "timer", "targets.json"]) rmSync(path.join(work, f), { force: true });
    writeFileSync(path.join(web, ".amplify/deployment-manifest.json"), "{}");
  });
  const secret = { ENGINE_SERVICE_TOKEN: "zz-engine-zz-engine", CRON_SECRET: "zz-cron-zz-cron-zz", OPS_COUNTER_KEY_SALT: "zz-salt-zz-salt-zz" };
  const base = {
    AWS_ACCOUNT_ID: ACCOUNT, ENGINE_PUBLIC_HOST: "engine.example.com", APP_BASE_URL: "https://site.example.app",
    AWS_ACCESS_KEY_ID: "zz-id", AWS_SECRET_ACCESS_KEY: "zz-access-zz", AWS_SESSION_TOKEN: "zz-session-zz", ...secret,
  };
  const run = (args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync("bash", [path.join(REPO, "infra/ops/web-release.sh"), ...args], {
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: `${bin}:${process.env.PATH}`, WEB_DIR: web, WEB_RELEASE_WAIT_SECONDS: "0", ...base, ...env },
    });
    const out = { code: r.status, log: r.stdout + r.stderr, calls: readFileSync(calls, "utf8"), stdin: readFileSync(stdin, "utf8") };
    // whatever happens: no secret in the public log or on a command line, no account number in the log
    for (const v of [...Object.values(secret), "zz-access-zz", "zz-session-zz"]) {
      expect(out.log).not.toContain(v);
      expect(out.calls).not.toContain(v);
    }
    expect(out.log).not.toContain(ACCOUNT);
    return out;
  };

  it("unpack: takes only the site that was built", () => {
    execFileSync("tar", ["-czf", site, "-C", web, ".amplify"]);
    const sha = createHash("sha256").update(readFileSync(site)).digest("hex");
    rmSync(path.join(web, ".amplify"), { recursive: true });
    mkdirSync(path.join(web, ".amplify"));
    expect(run(["unpack", site], { SITE_SHA256: "b".repeat(64) }).code).toBe(1);
    expect(existsSync(path.join(web, ".amplify/deployment-manifest.json"))).toBe(false);
    expect(run(["unpack", site], { SITE_SHA256: sha }).code).toBe(0);
    expect(existsSync(path.join(web, ".amplify/deployment-manifest.json"))).toBe(true);
  });

  it("app: makes it once, with the site's own role, the free plan's size and one day of backups", () => {
    const first = run(["app"], { FAKE_NO_APP: "1" });
    expect(first.code, first.log).toBe(0);
    const made = JSON.parse(readFileSync(path.join(work, "create.json"), "utf8"));
    const envs = made.DefaultEnvironmentsConfiguration;
    expect(envs.map((e: { EnvironmentType: string }) => e.EnvironmentType)).toEqual(["PRODUCTION", "PREVIEW"]);
    for (const e of envs) {
      expect(e.EnvironmentPermissionsConfig.ExecutionRoleArn).toBe(`arn:aws:iam::${ACCOUNT}:role/insurance-app-web`);
      expect(e.Backend.Database).toEqual({ MaxBackendCapacityUnits: 1, BackupRetentionDays: 1 });
    }
    writeFileSync(calls, "");
    expect(run(["app"]).calls).not.toContain("curl");
    expect(run(["app"], { FAKE_DB: "PAUSED" }).log).toContain("mode resume");
  });

  it("settings: sets every name, secrets on stdin, the role, and no access logs", () => {
    const r = run(["settings"]);
    expect(r.code, r.log).toBe(0);
    for (const [n, v] of Object.entries(settings)) expect(r.calls).toContain(`var set ${n} ${v} --env production`);
    expect(r.calls).toContain("var set ENGINE_URL https://engine.example.com --env production");
    for (const n of SECRETS) expect(r.calls).toContain(`var set ${n} --secret --env production`);
    expect(r.stdin).toBe(Object.values(secret).join(""));
    expect(r.calls).toContain("--role-permissions-mode full");
    expect(r.calls).toContain("--access-log-cwl-sampling-rate 0 --access-log-s3-sampling-rate 0");
  });

  it("settings: refuses a missing or short secret, and a name somebody set by hand", () => {
    for (const env of [{ CRON_SECRET: "" }, { OPS_COUNTER_KEY_SALT: "short" }] as Record<string, string>[]) {
      const r = run(["settings"], env);
      expect(r.code).toBe(1);
      expect(r.calls).not.toContain("var set");
    }
    const r = run(["settings"], { FAKE_VARS: '{"Key":"DISPLAY_FOUND_NOT_CONFIRMED"}' });
    expect(r.code).toBe(1);
    expect(r.log).toContain("DISPLAY_FOUND_NOT_CONFIRMED");
    expect(r.calls).not.toContain("var set");
  });

  it("deploy: publishes the finished build, keeps logs 14 days, checks page, files and database", () => {
    for (const alerts of ["200", "409"]) {
      rmSync(path.join(work, "deployed"), { force: true });
      const r = run(["deploy"], { FAKE_ALERTS: alerts });
      expect(r.code, r.log).toBe(0);
      expect(r.calls).toContain("deploy --env production --prebuilt");
      expect(r.calls).toMatch(/put-retention-policy .*--retention-in-days 14/);
      expect(r.calls).not.toContain("rollback");
    }
  });

  it("deploy: goes back when the page, the files or the database fail; the first version cannot", () => {
    for (const env of [{ FAKE_PAGE: "500" }, { FAKE_STORAGE: "unreachable" }, { FAKE_ALERTS: "503" }] as Record<string, string>[]) {
      rmSync(path.join(work, "deployed"), { force: true });
      const r = run(["deploy"], env);
      expect(r.code).toBe(1);
      expect(r.calls).toContain("rollback --env production --id newnewnew1");
      expect(r.log).toContain("back on oldoldold1");
    }
    rmSync(path.join(work, "deployed"));
    writeFileSync(calls, "");
    const first = run(["deploy"], { FAKE_PAGE: "500", FAKE_BEFORE: "" });
    expect(first.code).toBe(1);
    expect(first.calls).not.toContain("rollback");
  });

  it("deploy: a refusal shows AWS's error code only", () => {
    const r = run(["deploy"], { FAKE_DEPLOY_FAILS: "1" });
    expect(r.code).toBe(1);
    expect(r.log).toContain("(AccessDeniedException)");
  });

  it("timer: the hourly deletion on this site, the password in a file only, stored once and then left alone", () => {
    for (const [env, verb] of [[{ FAKE_NO_TIMER: "1" }, "create"], [{}, "update"]] as [Record<string, string>, string][]) {
      writeFileSync(calls, "");
      writeFileSync(stdin, "");
      const r = run(["timer"], env);
      expect(r.code, r.log).toBe(0);
      // AWS lets only somebody who may read the stored password change it, and this role may not (live, 2026-12-27)
      expect(r.calls.includes("events create-connection")).toBe(verb === "create");
      expect(r.calls).not.toContain("events update-connection");
      expect(r.calls).toContain(`events ${verb}-api-destination`);
      expect(r.calls).toContain("--connection-arn arn:connection");
      expect(r.calls).toContain("https://site.example.app/api/internal/expire-sessions");
      expect(r.calls).toContain("--schedule-expression cron(17 * * * ? *) --state ENABLED");
      if (verb === "create") expect(JSON.parse(r.stdin).AuthParameters.ApiKeyAuthParameters).toEqual({ ApiKeyName: "Authorization", ApiKeyValue: `Bearer ${secret.CRON_SECRET}` });
      else expect(r.stdin).toBe("");
      expect(r.log).not.toContain(secret.CRON_SECRET);
      const [target] = JSON.parse(readFileSync(path.join(work, "targets.json"), "utf8"));
      expect(target).toMatchObject({ Arn: "arn:destination", RoleArn: `arn:aws:iam::${ACCOUNT}:role/insurance-boot-timer` });
    }
    writeFileSync(calls, "");
    expect(run(["timer"], { CRON_SECRET: "short" }).calls).not.toContain("events");
  });

  it("resume: wakes the database and deploys nothing", () => {
    expect(run(["resume"]).calls).toBe("aws amplifygen3 backend resume\n");
  });
});

describe("fresh-pages.mjs (D-156)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "fresh-pages-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const HOUR = "public, max-age=3600";
  const FOREVER = "public, max-age=31536000, immutable";
  const run = (routes: unknown[]) => {
    const file = path.join(dir, "manifest.json");
    writeFileSync(file, JSON.stringify({ version: 1, routes }));
    const r = spawnSync("node", [path.join(REPO, "web/scripts/fresh-pages.mjs"), file], { encoding: "utf8" });
    return { status: r.status, routes: JSON.parse(readFileSync(file, "utf8")).routes as { target: { cacheControl?: string } }[] };
  };
  const files = { source: "^/_next/static/.*$", target: { kind: "static", cacheControl: FOREVER } };
  const home = (cacheControl: string) => ({ source: "^/$", target: { kind: "rewrite", targetUri: "/index.html", cacheControl } });

  it("a browser asks for the newest page every time; files with a fingerprint are still kept", () => {
    const { status, routes } = run([files, home(HOUR), { source: "^/.*$", target: { kind: "static", cacheControl: HOUR } }]);
    expect(status).toBe(0);
    expect(routes.map((r) => r.target.cacheControl)).toEqual([FOREVER, "public, max-age=0, s-maxage=3600", "public, max-age=0, s-maxage=3600"]);
  });

  it("stops the release when the build's rules are not the ones it knows", () => {
    expect(run([files, home("public, max-age=7200")]).status).not.toBe(0);
    expect(run([files]).status).not.toBe(0);
    expect(run([files, home(HOUR), { source: "^/x$", target: { kind: "static", cacheControl: "public, max-age=60" } }]).status).not.toBe(0);
  });
});
