// infra/ops/live-check.sh against a fake site and engine (002 T024). The certificate and the full
// port scan need the real address, so curl and nmap are wrapped: curl sends https://engine.test to
// the local server, nmap answers from the environment.
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../../infra/ops/live-check.sh");
const TOKEN = "zz-bypass-zz";
const work = mkdtempSync(path.join(tmpdir(), "live-check-"));
let server: Server;
let base = "";
let wakes = 0;
let tokenOnEngine = false;
const healthy = { wake: 200, awakeAfter: 1, site: 200, health: 200, redirect: 308, location: "https://engine.test/health", compare: 401, store: 403, ports: "80/open/tcp//http///, 443/open/tcp//https///" };
let world = { ...healthy };
let readyAsked = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url!;
    const end = (status: number, headers: Record<string, string> = {}) => void res.writeHead(status, headers).end("{}");
    if (url.startsWith("/engine") && req.headers["x-ops-check"]) tokenOnEngine = true;
    if (url === "/api/engine/wake" && req.method === "POST") return wakes++, end(world.wake);
    if (url === "/api/health" || url === "/api/ready") return end(world.site);
    if (url === "/engine/ready") return end(++readyAsked > world.awakeAfter ? 200 : 502);
    if (url === "/engine/health") return end(world.health);
    if (url === "/plain/health") return end(world.redirect, world.redirect < 400 && world.redirect >= 300 ? { location: world.location } : {});
    if (url === "/engine/v1/compare") return end(world.compare);
    if (url === "/store/samples/v1/template.json") return end(world.store);
    return end(404);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const curl = execFileSync("bash", ["-c", "command -v curl"], { encoding: "utf8" }).trim();
  writeFileSync(path.join(work, "curl"), `#!/usr/bin/env bash\nargs=()\nfor a in "$@"; do args+=("\${a/#https:\\/\\/engine.test/${base}/engine}"); done\nexec ${curl} "\${args[@]}"\n`);
  writeFileSync(path.join(work, "nmap"), `#!/usr/bin/env bash\necho "Host: 192.0.2.1 () Ports: $FAKE_PORTS"\n`);
  for (const f of ["curl", "nmap"]) chmodSync(path.join(work, f), 0o755);
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(work, { recursive: true, force: true });
});
beforeEach(() => {
  world = { ...healthy };
  wakes = 0;
  readyAsked = 0;
  tokenOnEngine = false;
});

async function check(env: Record<string, string> = {}) {
  const all = {
    PATH: `${work}:${process.env.PATH}`,
    SITE_URL: base,
    ENGINE_URL: "https://engine.test",
    S3_BUCKET: "private-bucket-name",
    OPS_CHECK_TOKEN: TOKEN,
    LIVE_CHECK_PLAIN_URL: `${base}/plain`,
    LIVE_CHECK_STORE_URL: `${base}/store`,
    LIVE_CHECK_PAUSE: "0",
    LIVE_CHECK_WAKE_LIMIT: "20",
    FAKE_PORTS: world.ports,
    ...env,
  } as unknown as NodeJS.ProcessEnv;
  try {
    return { code: 0, out: (await promisify(execFile)("bash", [SCRIPT], { env: all })).stdout };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { code: err.code, out: err.stdout + err.stderr };
  }
}

describe("live-check.sh", () => {
  it("passes a healthy site, wakes it once, and prints neither bucket nor token", async () => {
    const r = await check();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain("every automatic line passes");
    expect(wakes).toBe(1);
    expect(r.out).not.toMatch(/private-bucket-name|zz-bypass-zz/);
    expect(tokenOnEngine).toBe(false); // the firewall token is for the site only
  });

  it.each([
    ["the wake is refused", { wake: 503 }, "0 wake"],
    ["the site is not ready", { site: 503 }, "1 site /api/ready"],
    ["the engine is not healthy", { health: 502 }, "1 engine /health"],
    ["http is answered without a redirect", { redirect: 200 }, "2 http"],
    ["http redirects to somewhere else", { location: "https://other.test/" }, "2 http"],
    ["another port is open", { ports: "22/open/tcp//ssh///, 80/open/tcp//http///, 443/open/tcp//https///" }, "3 open ports: 22 80 443"],
    ["the engine answers without its token", { compare: 200 }, "4 engine"],
    ["a stored file is public", { store: 200 }, "5 stored file"],
  ])("fails when %s", async (_, change, line) => {
    world = { ...healthy, ...change };
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.out).toMatch(new RegExp(`FAIL\\s+${line}`));
  });

  it("an engine that never gets ready fails, and a line that could not run is no pass", async () => {
    world.awakeAfter = Infinity;
    expect((await check({ LIVE_CHECK_WAKE_LIMIT: "1", LIVE_CHECK_PAUSE: "1" })).out).toMatch(/FAIL\s+0 wake: not ready/);
    world = { ...healthy };
    const r = await check({ S3_BUCKET: "" });
    expect(r.code).toBe(1);
    expect(r.out).toContain("SKIPPED  5 stored file");
  });
});
