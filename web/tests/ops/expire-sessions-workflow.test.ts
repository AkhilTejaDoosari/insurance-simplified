// The hourly expiry sweep runs from GitHub Actions (.github/workflows/expire-sessions.yml;
// owner 2026-11-29: stay on Vercel Hobby, whose crons are daily only). Static checks on the
// workflow text, then its shell step run with a fake `curl` on PATH: it skips with a notice
// when the secret or URL is missing, refuses a non-https URL, sends one POST to the sweep
// route with the secret on stdin only (never on curl's command line, never printed), and
// fails the job when curl reports a non-2xx answer.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const WORKFLOW = path.join(REPO, ".github/workflows/expire-sessions.yml");
const ROUTE_PATH = "/api/internal/expire-sessions";
const ROUTE_FILE = path.join(REPO, "web/app/api/internal/expire-sessions/route.ts");
const text = readFileSync(WORKFLOW, "utf8");

/** The first `run: |` block after `from`, de-indented. */
function runBlock(yaml: string, from = ""): string {
  const lines = yaml.slice(Math.max(0, yaml.indexOf(from))).split("\n");
  const start = lines.findIndex((l) => /^\s+run: \|\s*$/.test(l));
  expect(start).toBeGreaterThan(-1);
  const body: string[] = [];
  let indent = -1;
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === "") {
      body.push("");
      continue;
    }
    const lead = line.length - line.trimStart().length;
    if (indent < 0) indent = lead;
    if (lead < indent) break;
    body.push(line.slice(indent));
  }
  return body.join("\n");
}

const SECRET = "zz-fake-zz-fake-zz-fake"; // low entropy: not a real value, not a scanner hit
const work = mkdtempSync(path.join(tmpdir(), "expire-wf-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const script = path.join(work, "step.sh");
writeFileSync(script, runBlock(text));
// Fake curl: records its arguments and stdin, exits with $FAKE_CURL_EXIT.
const bin = path.join(work, "bin");
execFileSync("mkdir", ["-p", bin]);
writeFileSync(
  path.join(bin, "curl"),
  `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$FAKE_CURL_DIR/args"\ncat > "$FAKE_CURL_DIR/stdin"\necho '{"deleted":0,"failed":0}'\nexit "\${FAKE_CURL_EXIT:-0}"\n`,
);
chmodSync(path.join(bin, "curl"), 0o755);

function runStep(env: Record<string, string>, curlExit = 0, file = script) {
  const dir = mkdtempSync(path.join(work, "run-"));
  const r = spawnSync("bash", [file], {
    // only these variables: no CRON_SECRET/APP_BASE_URL leaks in from the test runner
    env: { NODE_ENV: "test", PATH: `${bin}:${process.env.PATH}`, FAKE_CURL_DIR: dir, FAKE_CURL_EXIT: String(curlExit), ...env },
    encoding: "utf8",
  });
  const args = existsSync(path.join(dir, "args")) ? readFileSync(path.join(dir, "args"), "utf8").split("\n") : null;
  const stdin = existsSync(path.join(dir, "stdin")) ? readFileSync(path.join(dir, "stdin"), "utf8") : null;
  return { status: r.status, out: `${r.stdout}${r.stderr}`, args, stdin };
}

describe("expire-sessions workflow (static)", () => {
  it("runs hourly and on demand, with no permissions and no third-party action", () => {
    expect(text).toMatch(/^on:\n {2}schedule:\n {4}- cron: "\d{1,2} \* \* \* \*"/m);
    expect(text).toMatch(/^ {2}workflow_dispatch:/m);
    expect(text).toMatch(/^permissions: \{\}$/m);
    expect(text).not.toMatch(/^\s*(-\s+)?uses:/m);
    expect(text).toMatch(/timeout-minutes: \d+/);
  });

  it("targets the sweep route with the CRON_SECRET secret and the APP_BASE_URL variable", () => {
    expect(text).toContain(`"$base${ROUTE_PATH}"`);
    expect(text).toContain("CRON_SECRET: ${{ secrets.CRON_SECRET }}");
    expect(text).toContain("APP_BASE_URL: ${{ vars.APP_BASE_URL }}");
    expect(existsSync(ROUTE_FILE)).toBe(true);
    expect(readFileSync(ROUTE_FILE, "utf8")).toMatch(/export const POST = /);
  });

  it("never prints the secret or traces the shell", () => {
    expect(text).not.toMatch(/set -[a-z]*x/);
    for (const line of text.split("\n").filter((l) => l.includes("CRON_SECRET"))) {
      expect(line).not.toMatch(/\becho\b.*\$\{?CRON_SECRET/);
    }
    // the only use of the value: piped to curl as a header on stdin
    expect(text).toMatch(/printf 'Authorization: Bearer %s\\n' "\$CRON_SECRET" \| curl/);
    expect(text).not.toMatch(/curl[^\n]*\$\{?CRON_SECRET/);
  });

  it("web/vercel.json no longer declares a cron (an hourly one fails a Hobby deploy)", () => {
    const vercel = path.join(REPO, "web/vercel.json");
    if (existsSync(vercel)) expect(JSON.parse(readFileSync(vercel, "utf8")).crons).toBeUndefined();
  });
});

describe("expire-sessions workflow step (fake curl)", () => {
  it("skips with a notice, and calls nothing, when the secret or the URL is missing", () => {
    const partial: Array<Record<string, string>> = [{}, { CRON_SECRET: SECRET }, { APP_BASE_URL: "https://app.example" }];
    for (const env of partial) {
      const r = runStep(env);
      expect(r.status).toBe(0);
      expect(r.out).toContain("::notice");
      expect(r.args).toBeNull();
    }
  });

  it("refuses a non-https URL before sending anything", () => {
    const r = runStep({ CRON_SECRET: SECRET, APP_BASE_URL: "http://app.example" });
    expect(r.status).not.toBe(0);
    expect(r.args).toBeNull();
    expect(r.out).not.toContain(SECRET);
  });

  it("sends one POST to the route, the secret on stdin only, with a timeout and --fail-with-body", () => {
    const r = runStep({ CRON_SECRET: SECRET, APP_BASE_URL: "https://app.example/" });
    expect(r.status).toBe(0);
    expect(r.args).not.toBeNull();
    const args = r.args!;
    expect(args).toContain("https://app.example/api/internal/expire-sessions");
    expect(args).toEqual(expect.arrayContaining(["--fail-with-body", "--max-time", "--request", "POST", "--header", "@-"]));
    expect(args.join(" ")).not.toContain(SECRET);
    expect(r.stdin).toBe(`Authorization: Bearer ${SECRET}\n`);
    expect(r.out).not.toContain(SECRET);
  });

  it("fails the job when curl reports a non-2xx answer", () => {
    const r = runStep({ CRON_SECRET: SECRET, APP_BASE_URL: "https://app.example" }, 22);
    expect(r.status).not.toBe(0);
    expect(r.out).not.toContain(SECRET);
  });
});

describe("the old site, while both are up (002 T030 to T050)", () => {
  const old = path.join(work, "old.sh");
  writeFileSync(old, runBlock(text, "- name: The same on the old site"));

  it("is swept too, even when the new site's sweep failed", () => {
    expect(text.slice(text.indexOf("- name: The same on the old site"))).toMatch(/^.*\n\s+if: \$\{\{ !cancelled\(\) \}\}/);
    const r = runStep({ CRON_SECRET: SECRET, OLD_SITE_URL: "https://old.example/" }, 0, old);
    expect(r.status).toBe(0);
    expect(r.args).toContain(`https://old.example${ROUTE_PATH}`);
    expect(r.args!.join(" ") + r.out).not.toContain(SECRET);
    expect(r.stdin).toBe(`Authorization: Bearer ${SECRET}\n`);
  });

  it("does nothing without the variable; fails without the secret, on http and on a refusal", () => {
    expect(runStep({ CRON_SECRET: SECRET }, 0, old)).toMatchObject({ status: 0, args: null });
    expect(runStep({ OLD_SITE_URL: "https://old.example" }, 0, old)).toMatchObject({ status: 1, args: null });
    expect(runStep({ CRON_SECRET: SECRET, OLD_SITE_URL: "http://old.example" }, 0, old)).toMatchObject({ status: 1, args: null });
    expect(runStep({ CRON_SECRET: SECRET, OLD_SITE_URL: "https://old.example" }, 22, old).status).not.toBe(0);
  });
});
