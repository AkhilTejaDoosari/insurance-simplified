// infra/ops/copy-samples.sh (002 T017) with fake `curl` and `aws` on PATH: only checked files under
// samples/v1/ reach S3, the template goes last, nothing is written when a check fails, and the
// public log shows no key, address or account number. Made-up files only.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../../infra/ops/copy-samples.sh");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const PDF_A = "%PDF-1.7 made-up a";
const PDF_B = "%PDF-1.7 made-up b";
const template = (...shas: string[]) => JSON.stringify({ version: 1, documents: shas.map((sha256) => ({ sha256 })) });

const work = mkdtempSync(path.join(tmpdir(), "copy-samples-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const bin = path.join(work, "bin");
const supabase = path.join(work, "supabase"); // what the fake Supabase holds
const s3 = path.join(work, "s3"); // what the fake S3 received
const calls = path.join(work, "calls");
mkdirSync(bin);

const fake = (name: string, body: string) => {
  writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path.join(bin, name), 0o755);
};
// curl: refuses without the key on stdin; lists a folder or gives a file
fake(
  "curl",
  `headers=$(cat); out=""; data=""; url=""
echo "curl $*" >> "${calls}"
while [ $# -gt 0 ]; do case "$1" in
  --output) out=$2; shift 2;; --data) data=$2; shift 2;;
  --header|--proto|--connect-timeout|--max-time|--max-filesize) shift 2;;
  https://*) url=$1; shift;; *) shift;; esac; done
grep -q 'Bearer ops-secret-value' <<<"$headers" || exit 22
[ -n "\${FAKE_CURL_FAIL:-}" ] && { echo "curl: (22) failed $url" >&2; exit 22; }
case "$url" in
  https://project.example/storage/v1/object/list/old-bucket)
    dir="${supabase}/$(jq -r .prefix <<<"$data")"
    for f in "$dir"/*; do [ -e "$f" ] || continue
      if [ -d "$f" ]; then jq -nc --arg n "$(basename "$f")" '{name:$n,id:null}'; else jq -nc --arg n "$(basename "$f")" '{name:$n,id:"x"}'; fi
    done | jq -sc .;;
  https://project.example/storage/v1/object/old-bucket/*) cp "${supabase}/\${url#*/old-bucket/}" "$out" 2>/dev/null || exit 22;;
  *) exit 3;;
esac`,
);
fake(
  "aws",
  `echo "aws $*" >> "${calls}"
[ "$1 $2" = "s3api put-object" ] || { echo "AccessDenied" >&2; exit 254; }
shift 2
while [ $# -gt 0 ]; do case "$1" in --bucket) b=$2;; --key) k=$2;; --body) f=$2;; --content-type) t=$2;; esac; shift 2; done
[ -n "\${FAKE_AWS_FAIL:-}" ] && { echo "AccessDenied: arn:aws:sts::111122223333:role/x on $b/$k" >&2; exit 254; }
mkdir -p "$(dirname "${s3}/$b/$k")"; cp "$f" "${s3}/$b/$k"; echo "$t" > "${s3}/$b/$k.type"
echo '{"ETag":"etag-value"}'`,
);

const seed = (files: Record<string, string>) => {
  for (const dir of [supabase, s3]) rmSync(dir, { recursive: true, force: true });
  for (const [key, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(supabase, key)), { recursive: true });
    writeFileSync(path.join(supabase, key), body);
  }
};
const doc = (body: string, name = sha(body)) => ({ [`samples/v1/documents/${name}.pdf`]: body });
const good = () => ({ ...doc(PDF_A), ...doc(PDF_B), "samples/v1/template.json": template(sha(PDF_A), sha(PDF_B)) });

const ENV = { SUPABASE_URL: "https://project.example/", SUPABASE_OPS_KEY: "ops-secret-value", SUPABASE_STORAGE_BUCKET: "old-bucket", S3_BUCKET: "new-bucket" };
const run = (env: Record<string, string> = {}) => {
  const r = spawnSync("bash", [SCRIPT], { encoding: "utf8", env: { NODE_ENV: "test", PATH: `${bin}:${process.env.PATH}`, ...ENV, ...env } });
  const log = r.stdout + r.stderr;
  // whatever happens, the public log holds none of these
  expect(log).not.toMatch(/ops-secret-value|project\.example|old-bucket|new-bucket|111122223333|etag-value|[0-9a-f]{64}/);
  return { code: r.status, log, calls: readFileSync(calls, "utf8") };
};
const stored = (key: string) => readFileSync(path.join(s3, "new-bucket", key), "utf8");

beforeEach(() => {
  writeFileSync(calls, "");
  seed(good());
});

describe("copy-samples.sh", () => {
  it("copies the checked files with their types, the template last, and prints counts only", () => {
    const r = run();
    expect(r.log).toBe("Checked: names, sizes, types, contents.\nCopied to S3: pdf=2 template=1\n");
    expect(r.code).toBe(0);
    expect(stored(`samples/v1/documents/${sha(PDF_A)}.pdf`)).toBe(PDF_A);
    expect(stored(`samples/v1/documents/${sha(PDF_A)}.pdf.type`)).toBe("application/pdf\n");
    expect(stored("samples/v1/template.json.type")).toBe("application/json\n");
    const puts = r.calls.split("\n").filter((l) => l.startsWith("aws "));
    expect(puts).toHaveLength(3);
    expect(puts[2]).toContain("--key samples/v1/template.json");
    expect(r.calls).not.toContain("ops-secret-value"); // the key never is on a command line
  });

  it("overwrites on a second run", () => {
    run();
    seed({ ...doc(PDF_B), "samples/v1/template.json": template(sha(PDF_B)) });
    expect(run().code).toBe(0);
    expect(stored("samples/v1/template.json")).toBe(template(sha(PDF_B)));
  });

  const bad: [string, Record<string, string>, RegExp][] = [
    ["a PDF with an unexpected name", { ...good(), ...doc(PDF_A, "plan") }, /key check/],
    ["another file next to the template", { ...good(), "samples/v1/notes.txt": "x" }, /key check/],
    ["no PDF", { "samples/v1/template.json": template(sha(PDF_A)) }, /key check/],
    ["no template", { ...doc(PDF_A) }, /key check/],
    ["a file that is not a PDF", { ...good(), ...doc("<html>") }, /type check/],
    ["bytes that do not match the name", { ...good(), ...doc("%PDF-1.7 swapped", sha(PDF_A)) }, /content check/],
    ["a template that is not JSON", { ...good(), "samples/v1/template.json": "%PDF-1.7" }, /type check/],
    ["a template without documents", { ...good(), "samples/v1/template.json": "{}" }, /type check/],
    ["a template that names a missing PDF", { ...good(), "samples/v1/template.json": template(sha(PDF_A), sha("gone")) }, /content check/],
  ];
  it.each(bad)("%s: writes nothing", (_name, files, message) => {
    seed(files);
    const r = run();
    expect(r.code).toBe(1);
    expect(r.log).toMatch(message);
    expect(r.calls).not.toContain("aws ");
    expect(existsSync(s3)).toBe(false);
  });

  it("a missing or malformed setting stops before any request", () => {
    for (const env of [...Object.keys(ENV).map((n) => ({ [n]: "" })), { SUPABASE_URL: "http://project.example" }, { S3_BUCKET: "a b" }, { SUPABASE_STORAGE_BUCKET: "../x" }]) {
      const r = run(env as Record<string, string>);
      expect(r.code).toBe(1);
      expect(r.calls).toBe("");
    }
  });

  it("a refusal by either side fails, without their messages", () => {
    expect(run({ FAKE_CURL_FAIL: "1" })).toMatchObject({ code: 1, log: "::error title=Copy samples::could not list the sample\n" });
    const r = run({ FAKE_AWS_FAIL: "1" });
    expect(r.code).toBe(1);
    expect(r.log).toMatch(/could not write a sample PDF to S3\n$/);
  });
});

describe("copy-samples.yml", () => {
  const code = readFileSync(path.join(path.resolve(__dirname, "../../.."), ".github/workflows/copy-samples.yml"), "utf8").replace(/^\s*#.*$/gm, "");
  const [before, copy] = code.split("\n  copy:\n");

  it("runs by hand only, and only the approved job gets an identity or a key", () => {
    expect(code).toMatch(/^on:\n  workflow_dispatch:\n/m);
    expect(code).not.toMatch(/push:|pull_request|schedule/);
    expect(copy).toMatch(/^    environment: production$/m);
    expect(copy).toContain("if: needs.ready.outputs.ready == 'true'");
    expect(before).not.toMatch(/id-token|secrets\.|environment:/);
    for (const m of code.matchAll(/uses: (\S+)/g)) expect(m[1]).toMatch(/@[0-9a-f]{40}$/);
  });
});
