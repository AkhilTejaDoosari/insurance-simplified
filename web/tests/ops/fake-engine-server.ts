// A throw-away "AWS server" for the scripts of infra/engine-vps: a git repository with two
// versions of them, and fake docker, aws, flock, timeout, systemctl, sleep and date in front
// of the PATH. State is in files, so a test can read and change it between runs. Nothing
// here reaches Docker or AWS; every key is made up.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const DIR = path.resolve(__dirname, "../../../infra/engine-vps");
export const KEYS = {
  ENGINE_SERVICE_TOKEN: "zz-token-1$HOME",
  ENGINE_ANTHROPIC_API_KEY: "zz-claude-2",
  ENGINE_GEMINI_PAID_API_KEY: "zz-gemini-3",
};
export const DIGEST1 = `sha256:${"1".repeat(64)}`;
export const DIGEST2 = `sha256:${"2".repeat(64)}`;
export const img = (sha: string) => `insurance-app-engine:${sha.slice(0, 12)}`;

const FAKES: Record<string, string> = {
  // up starts containers, down and rm remove them; /health answers for images in "healthy"
  docker: `
echo "ENGINE_IMAGE=\${ENGINE_IMAGE:-} \${LEAK:+LEAK }$*" >> "$FAKE/calls"
image_file() { echo "$FAKE/images/$(echo "$1" | tr '/:@' '___')"; }
case "$1 \${2:-}" in
  "ps "*) cat "$FAKE/containers" 2>/dev/null; exit 0 ;;
  "exec "*) cat "$FAKE/ai-month" 2>/dev/null; exit ;;
  "rm "*) [ -e "$FAKE/undeletable" ] || rm -f "$FAKE/containers"; exit 0 ;;
  "volume inspect") [ -d "$FAKE/signs" ] && echo "$FAKE/signs"; exit ;;
  "login "*) cat > "$FAKE/login"; exit 0 ;;
  "pull "*) [ ! -e "$FAKE/no-pull" ] || exit 1; echo "\${4:-$3}" > "$(image_file "\${4:-$3}")"; exit 0 ;;
  "tag "*) cp "$(image_file "$2")" "$(image_file "$3")"; echo "\${3#*:}" >> "$FAKE/tags"; exit ;;
  "image ls") cat "$FAKE/tags" 2>/dev/null; exit 0 ;;
  "image rm") exit 0 ;;
  "image inspect")
    case "$4" in
      *RepoDigests*) cat "$(image_file "$5")" 2>/dev/null ;;
      *revision*) cat "$FAKE/revision" 2>/dev/null; exit 0 ;;
      *) echo "id-of-$5" ;;
    esac
    exit ;;
  "inspect "*) echo "true false"; exit 0 ;;
  "compose "*)
    case " $* " in
      *" down "*) [ -e "$FAKE/undeletable" ] || [ -e "$FAKE/down-fails" ] || rm -f "$FAKE/containers"; exit 0 ;;
      *" up "*) echo cid > "$FAKE/containers"; cp "$FAKE/run/keys.env" "$FAKE/keys-at-start"; exit 0 ;;
      *" ps "*) cat "$FAKE/containers"; exit 0 ;;
      *" exec "*) grep -qxF "$ENGINE_IMAGE" "$FAKE/healthy"; exit ;;
    esac ;;
esac
echo "fake docker does not know: $*" >&2
exit 1`,
  aws: `
echo "$*" >> "$FAKE/aws-calls"
case "$1 $2" in
  "ssm get-parameter") cat "$FAKE/params/$(basename "$4")" 2>/dev/null || exit 254 ;;
  "sts get-caller-identity") echo 123456789012 ;;
  "ecr get-login-password") echo zz-registry-password ;;
  "logs "*) exit 0 ;;
  *) exit 1 ;;
esac`,
  // "flock -w <seconds> <fd>": busy while the file lock-<fd> exists (8 = a job, 9 = a boot or deploy)
  flock: `echo "$*" >> "$FAKE/flock-calls"; [ ! -e "$FAKE/lock-$3" ] || exit 1
if [ -e "$FAKE/used-while-waiting" ] && [ "$3" = 8 ]; then rm "$FAKE/used-while-waiting"; touch "$FAKE/signs/last-job"; fi`,
  timeout: `shift; exec "$@"`,
  systemctl: `echo "$*" >> "$FAKE/systemctl-calls"; [ ! -e "$FAKE/systemctl-fails" ]`,
  sleep: "exit 0",
  date: `if [ "$*" = "-u +%F" ] && [ -f "$FAKE/day" ]; then cat "$FAKE/day"; else exec /bin/date "$@"; fi`,
};

export class FakeServer {
  readonly root = mkdtempSync(path.join(tmpdir(), "engine-server-"));
  readonly fake = path.join(this.root, "fake");
  readonly repo = path.join(this.root, "repo");
  readonly state = path.join(this.fake, "state");
  readonly run = path.join(this.fake, "run");
  readonly units = path.join(this.fake, "units");
  readonly sha1: string;
  readonly sha2: string;

  constructor() {
    for (const d of ["bin", "params", "images", "signs", "units"]) mkdirSync(path.join(this.fake, d), { recursive: true });
    for (const [name, body] of Object.entries(FAKES)) {
      const file = path.join(this.fake, "bin", name);
      writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(file, 0o755);
    }
    mkdirSync(path.join(this.repo, "infra"), { recursive: true });
    const vps = path.join(this.repo, "infra/engine-vps");
    cpSync(DIR, vps, { recursive: true, filter: (f) => ![".env", ".deployed-image"].includes(path.basename(f)) });
    this.git("init", "-q");
    this.git("config", "user.email", "t@example.invalid");
    this.git("config", "user.name", "t");
    this.git("add", "-A");
    this.git("commit", "-qm", "one");
    this.sha1 = this.git("rev-parse", "HEAD");
    writeFileSync(path.join(vps, "systemd/insurance-second.service"), "[Unit]\nDescription=only in version two\n");
    this.git("add", "-A");
    this.git("commit", "-qm", "two");
    this.sha2 = this.git("rev-parse", "HEAD");
    for (const [name, value] of Object.entries(KEYS)) this.write(`params/${name}`, `${value}\n`);
    this.write("healthy", "");
    this.write("uptime", "100.00 50.00\n");
  }

  git(...args: string[]) {
    return execFileSync("git", ["-C", this.repo, ...args], { encoding: "utf8" }).trim();
  }
  checkout(sha: string) {
    this.git("checkout", "--quiet", "--force", "--detach", sha);
  }
  head() {
    return this.git("rev-parse", "HEAD");
  }
  write(name: string, text: string) {
    writeFileSync(path.join(this.fake, name), text);
  }
  read(name: string) {
    const file = path.join(this.fake, name);
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  }
  has(name: string) {
    return existsSync(path.join(this.fake, name));
  }
  remove(name: string) {
    rmSync(path.join(this.fake, name), { force: true, recursive: true });
  }

  /** Run one script; the call logs start empty. */
  sh(script: string, args: string[] = [], env: Record<string, string> = {}) {
    for (const f of ["calls", "aws-calls", "flock-calls", "systemctl-calls"]) this.write(f, "");
    const r = spawnSync("bash", [path.join(this.repo, "infra/engine-vps", script), ...args], {
      encoding: "utf8",
      env: {
        PATH: `${path.join(this.fake, "bin")}:${process.env.PATH}`,
        HOME: this.root,
        FAKE: this.fake,
        INSURANCE_STATE_DIR: this.state,
        INSURANCE_RUN_DIR: this.run,
        INSURANCE_UNIT_DIR: this.units,
        INSURANCE_UPTIME_FILE: path.join(this.fake, "uptime"),
        DEPLOY_HEALTH_TIMEOUT: "2",
        ...env,
      } as unknown as NodeJS.ProcessEnv,
    });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, calls: this.read("calls") };
  }

  /** What the release workflow does: check the commit out, then deploy.sh. */
  deploy(sha: string, digest: string, healthy: string[], env: Record<string, string> = {}) {
    this.checkout(sha);
    this.write("healthy", healthy.map((h) => `${h}\n`).join(""));
    return this.sh("deploy.sh", [sha, digest], {
      ENGINE_PUBLIC_HOST: "engine.example.org",
      ENGINE_WEB_URL: "https://site.example.org",
      ...env,
    });
  }

  close() {
    rmSync(this.root, { recursive: true, force: true });
  }
}

/** After each test: spawnSync blocks the test worker, and vitest gives up on a worker that has
 *  not answered for 60 seconds. This lets it answer. */
export const breathe = () => new Promise<void>((done) => setTimeout(done, 20));

/** Everything a script printed or passed on a command line, to search for a key. */
export function leaks(server: FakeServer, out: string): string[] {
  const seen = [out, ...["calls", "aws-calls", "systemctl-calls"].map((f) => server.read(f))].join("\n");
  return [...Object.values(KEYS), "zz-registry-password"].filter((v) => seen.includes(v));
}
