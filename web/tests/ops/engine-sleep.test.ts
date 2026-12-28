// The sleeping server (002 T040, FR-005, FR-026): boot.sh after every wake, idle-stop.sh every
// minute, install.sh and the systemd units, against a fake clock, docker, aws and systemctl
// (fake-engine-server.ts). The worker's real lock and signs: engine/tests/ops/test_activity.py.
import { existsSync, readFileSync, readdirSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DIGEST1, DIGEST2, DIR, FakeServer, KEYS, breathe, img, leaks } from "./fake-engine-server";

let s: FakeServer;
afterEach(async () => {
  s.close();
  await breathe();
});

const DAY = "2027-01-15";
const onTime = () => s.read("state/on-time");
const stopped = () => s.read("systemctl-calls").includes("poweroff");

/** A server that is installed, with a release and running containers, one minute after a boot. */
function running() {
  s = new FakeServer();
  s.checkout(s.sha1);
  expect(s.sh("install.sh").status).toBe(0);
  s.write("state/release", `${s.sha1} ${DIGEST1}\n \n`);
  s.write("state/host.env", "ENGINE_PUBLIC_HOST=engine.example.org\nENGINE_WEB_URL=https://site.example.org\n");
  s.write(`images/${img(s.sha1).replace(/[/:@]/g, "_")}`, `registry/insurance-app-engine@${DIGEST1}\n`);
  s.write("containers", "cid\n");
  s.write("day", `${DAY}\n`);
  s.write("uptime", "0.00 0.00\n");
}

let clock = 0;
beforeEach(() => {
  clock = 0;
});
/** One run of the timer after `seconds`; true when the server was told to stop. */
function look(seconds = 60) {
  clock += seconds;
  s.write("uptime", `${clock}.42 1.00\n`);
  const r = s.sh("idle-stop.sh");
  return { stop: stopped(), out: r.out, calls: r.calls };
}
let used = 1_000_000;
/** The engine or the worker touches its sign. */
function sign(name: "last-request" | "last-job") {
  s.write(`signs/${name}`, "");
  used += 1;
  utimesSync(path.join(s.fake, "signs", name), used, used);
}

describe("idle-stop.sh: 20 minutes without use", { timeout: 90_000 }, () => {
  it("stops after 20 idle minutes, not before, and removes the containers and keys first", () => {
    running();
    s.write("run/keys.env", "x");
    for (let minute = 1; minute < 20; minute++) expect(look().stop, `minute ${minute}`).toBe(false);
    const last = look();
    expect(last.stop).toBe(true);
    expect(last.out).toContain('"reason":"idle"');
    expect(last.calls).toMatch(/ down --remove-orphans/);
    expect(last.calls).not.toMatch(/ down .*(-v|--volumes)\b/);
    expect(s.has("containers") || s.has("run/keys.env")).toBe(false);
  });

  it("a request or a read starts the 20 minutes again", () => {
    running();
    for (const name of ["last-request", "last-job"] as const) {
      look(18 * 60);
      sign(name);
      expect(look().stop, name).toBe(false);
      expect(look(19 * 60).stop, name).toBe(false);
      sign(name);
      look();
    }
    expect(look(20 * 60).stop).toBe(true);
  });

  it("signs of an earlier day on the disk are not use", () => {
    running();
    sign("last-request");
    sign("last-job");
    look();
    expect(look(19 * 60).stop).toBe(true); // 20 minutes since the boot
  });

  it("still stops when Docker, the volume or the engine never came up", () => {
    running();
    s.remove("signs");
    s.remove("containers");
    look();
    expect(look(19 * 60).stop).toBe(true);
  });

  it("stops also when the containers cannot be removed, and tries again when the shutdown is refused", () => {
    running();
    s.write("undeletable", "");
    s.write("systemctl-fails", "");
    look();
    expect(look(20 * 60).out).toContain("trying again");
    s.remove("systemctl-fails");
    expect(look().stop).toBe(true);
  });

  it("a wall clock that jumps changes nothing: only the uptime counts", () => {
    running();
    look();
    s.write("day", "2031-01-01\n");
    expect(look().stop).toBe(false);
    s.write("day", "2020-01-01\n");
    expect(look().stop).toBe(false);
    s.write("day", `${DAY}\n`);
    expect(look().stop).toBe(false);
    expect(onTime()).toContain(`${DAY} 120\n`); // the days of the jump did not lose it
  });
});

describe("idle-stop.sh: a read in progress", { timeout: 90_000 }, () => {
  it("is never cut, however long, while it gives signs; the server stops after it", () => {
    running();
    s.write("signs/job.lock", "");
    s.write("lock-8", "");
    for (let i = 0; i < 4; i++) {
      sign("last-job");
      look();
      expect(look(25 * 60).stop).toBe(false);
    }
    s.remove("lock-8");
    expect(look().stop).toBe(true);
  });

  it("waits longer for the lock than one call to the web app takes, then keeps it while stopping", () => {
    running();
    s.write("signs/job.lock", "");
    look();
    look(20 * 60);
    expect(s.read("flock-calls")).toContain("-w 70 8");
  });

  it("a read that ends while it waits is use: the visitor gets 20 minutes for the result", () => {
    running();
    s.write("signs/job.lock", "");
    sign("last-job");
    look();
    s.write("used-while-waiting", "");
    const r = look(20 * 60);
    expect(r.stop).toBe(false);
    expect(s.has("containers")).toBe(true);
    expect(look().stop).toBe(false);
    expect(look(19 * 60).stop).toBe(false);
    expect(look().stop).toBe(true);
  });

  it("one that hangs for an hour does not keep the server on for ever", () => {
    running();
    s.write("signs/job.lock", "");
    s.write("lock-8", "");
    sign("last-job");
    look();
    expect(look(58 * 60).stop).toBe(false);
    const r = look(60);
    expect(r.stop).toBe(true);
    expect(r.out).toContain("hangs");
  });

  it("a hanging read stays visible even when requests keep coming", () => {
    running();
    s.write(`state/on-time`, `${DAY} 43200\n`);
    s.write("signs/job.lock", "");
    s.write("lock-8", "");
    look();
    for (let i = 0; i < 5; i++) {
      sign("last-request");
      expect(look(10 * 60).stop).toBe(false);
    }
    sign("last-request");
    expect(look(10 * 60).stop).toBe(true);
  });

  it("a crashed worker holds no lock, so its lock file alone keeps nothing on", () => {
    running();
    s.write("signs/job.lock", "");
    look();
    expect(look(20 * 60).stop).toBe(true);
  });
});

describe("idle-stop.sh: 720 minutes a day while testing (D-158; 360 before the public release)", { timeout: 90_000 }, () => {
  const busy = (seconds: number) => {
    sign("last-request");
    return look(seconds);
  };

  it("counts the minutes on the disk and stops at 720, also when the server is used", () => {
    running();
    s.write("state/on-time", `2027-01-14 9000\n${DAY} 43020\n`);
    expect(busy(60).stop).toBe(false);
    expect(busy(60).stop).toBe(false);
    const r = busy(60);
    expect(r.stop).toBe(true);
    expect(r.out).toContain('{"event":"stop","reason":"daily-limit","minutes":720}');
    expect(onTime()).toBe(`2027-01-14 9000\n${DAY} 43200\n`);
  });

  it("lets a read end first", () => {
    running();
    s.write("state/on-time", `${DAY} 43200\n`);
    s.write("signs/job.lock", "");
    s.write("lock-8", "");
    sign("last-job");
    expect(look().stop).toBe(false);
    s.remove("lock-8");
    expect(look().stop).toBe(true);
  });

  it("a later wake that day stops at the first look; the next day is open again", () => {
    running();
    s.write("state/on-time", `${DAY} 43200\n`);
    expect(look().stop).toBe(true);
    s.write("day", "2027-01-16\n");
    s.remove("run/idle");
    clock = 0;
    expect(look().stop).toBe(false);
    expect(onTime()).toBe(`${DAY} 43200\n2027-01-16 60\n`);
  });

  it("the change of day at midnight starts a new count and loses nothing", () => {
    running();
    s.write("state/on-time", `${DAY} 20000\n`);
    busy(60);
    s.write("day", "2027-01-16\n");
    expect(busy(60).stop).toBe(false);
    expect(onTime()).toBe(`${DAY} 20060\n2027-01-16 60\n`);
  });

  it("counts the boot time and a timer that came late", () => {
    running();
    busy(95);
    busy(600);
    expect(onTime()).toBe(`${DAY} 695\n`);
  });

  it("a missing or damaged counter closes the day: it stops, and tomorrow works again", () => {
    for (const damage of [null, "garbage\n", `${DAY} -5\n`, `${DAY} 12\n\0\0\0`, `${DAY}\n`, `${DAY} 99999999999999999999\n`]) {
      running();
      if (damage === null) s.remove("state/on-time");
      else s.write("state/on-time", damage);
      expect(look().stop, JSON.stringify(damage)).toBe(true);
      expect(onTime(), JSON.stringify(damage)).toContain(`${DAY} 43200\n`);
      s.write("day", "2027-01-16\n");
      expect(look().stop, "tomorrow").toBe(false);
      s.close();
    }
    running();
  });

  it("a day that cannot be read or saved stops the server", () => {
    running();
    s.write("day", "no date\n");
    expect(look().stop).toBe(true);
    s.close();
    running();
    s.remove("state");
    expect(look().stop).toBe(true);
  });

  it("a damaged idle record or uptime counts towards stopping", () => {
    running();
    look();
    s.write("run/idle", "x y z\n");
    expect(look(20 * 60).stop).toBe(true);
    s.close();
    running();
    clock = 0;
    s.write("uptime", "soon\n");
    s.sh("idle-stop.sh");
    expect(stopped()).toBe(true);
  });

  it("stops after 26 hours whatever the counters and locks say", () => {
    running();
    s.write("signs/job.lock", "");
    s.write("lock-8", "");
    look(93_600 - 60);
    sign("last-job");
    sign("last-request");
    s.write("day", "2027-01-16\n");
    expect(look().stop).toBe(true);
  });

  it("tells CloudWatch the day's minutes every 10 minutes: numbers only", () => {
    running();
    for (let i = 0; i < 9; i++) look();
    expect(s.read("aws-calls")).toBe("");
    look();
    const calls = s.read("aws-calls");
    expect(calls).toContain("--log-group-name /insurance-app/host");
    expect(calls).toContain('{\\"event\\":\\"on-time\\",\\"reason\\":\\"counting\\",\\"minutes\\":10}');
    const json = calls.split("--log-events ")[1].trim();
    expect(JSON.parse(JSON.parse(json)[0].message)).toEqual({ event: "on-time", reason: "counting", minutes: 10 });
  });

  it("sends the month's AI spend beside it and before the stop; only a plain number", () => {
    running();
    s.write("ai-month", "1.250000\n");
    look(600);
    const messages = () => [...s.read("aws-calls").matchAll(/--log-events (.*)/g)].map((m) => JSON.parse(JSON.parse(m[1])[0].message));
    expect(messages()).toContainEqual({ metric: "ai_month", usd: 1.25 });
    expect(look(600).stop).toBe(true);
    expect(messages()).toContainEqual({ metric: "ai_month", usd: 1.25 });
    s.close();
    running();
    clock = 0;
    s.write("ai-month", "Traceback: some text\n");
    look(600);
    expect(messages().map((m) => m.event)).toEqual(["on-time"]);
    expect(look(600).stop).toBe(true); // a missing number never holds the stop up
  });
});

describe("idle-stop.sh: a deploy or boot at work", { timeout: 90_000 }, () => {
  it("holds it off for 45 minutes at most", () => {
    running();
    s.write("lock-9", "");
    s.write("run/work.since", "60\n");
    look();
    expect(look(20 * 60).stop).toBe(false);
    expect(s.has("containers")).toBe(true);
    expect(look(23 * 60).stop).toBe(false);
    expect(look(3 * 60).stop).toBe(true);
  });

  it("a lock without a readable start does not hold it off", () => {
    running();
    s.write("lock-9", "");
    s.write("run/work.since", "?\n");
    look();
    expect(look(20 * 60).stop).toBe(true);
  });

  it("an ended deploy leaves nothing behind that holds it off", () => {
    running();
    s.write("run/work.since", "60\n"); // the file stays; the lock is free
    look();
    expect(look(20 * 60).stop).toBe(true);
  });
});

describe("boot.sh", { timeout: 90_000 }, () => {
  it("removes leftovers first, reads the keys into memory and starts the deployed image", () => {
    running();
    const r = s.sh("boot.sh", ["start"]);
    expect(r.status, r.out).toBe(0);
    const order = r.calls.split("\n").filter((l) => / (down|up) /.test(l)).map((l) => l.match(/ (down|up) /)![1]);
    expect(order).toEqual(["down", "up"]);
    expect(r.calls).toContain(`ENGINE_IMAGE=${img(s.sha1)} compose`);
    expect(r.calls).not.toMatch(/ pull | login /); // the image is on the disk already
    expect(s.read("keys-at-start")).toContain(`ENGINE_SERVICE_TOKEN='${KEYS.ENGINE_SERVICE_TOKEN}'`);
    expect(statSync(path.join(s.run, "keys.env")).mode & 0o777).toBe(0o600);
    expect(leaks(s, r.out)).toEqual([]);
  });

  it("refuses to start while a key is the placeholder, missing or empty, and leaves no container with old keys", () => {
    for (const value of ["PLACEHOLDER\n", "\n", null]) {
      running();
      if (value === null) s.remove("params/ENGINE_GEMINI_PAID_API_KEY");
      else s.write("params/ENGINE_GEMINI_PAID_API_KEY", value);
      const r = s.sh("boot.sh", ["start"]);
      expect(r.status).not.toBe(0);
      expect(r.out).toContain("ENGINE_GEMINI_PAID_API_KEY");
      expect(r.out).not.toContain("ENGINE_SERVICE_TOKEN");
      expect(leaks(s, r.out)).toEqual([]);
      expect(r.calls).not.toMatch(/ up /);
      expect(s.has("containers") || s.has("run/keys.env")).toBe(false);
      s.close();
    }
    running();
  });

  it("does not start when an old container cannot be removed", () => {
    running();
    s.write("undeletable", "");
    const r = s.sh("boot.sh", ["start"]);
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toMatch(/ up /);
  });

  it("removes by force what Compose leaves", () => {
    running();
    s.write("down-fails", "");
    expect(s.sh("boot.sh", ["start"]).calls).toContain("rm -f cid");
  });

  it("waits quietly before the first deploy, and does not start on a used-up day", () => {
    running();
    s.write("state/on-time", `${DAY} 43200\n`);
    const full = s.sh("boot.sh", ["start"]);
    expect(full.status).toBe(0);
    expect(full.out).toContain("used up");
    s.write("state/on-time", "");
    s.remove("state/release");
    const first = s.sh("boot.sh", ["start"]);
    expect(first.status).toBe(0);
    expect(first.out).toContain("nothing is deployed yet");
    expect(`${full.calls}${first.calls}`).not.toMatch(/ up /);
  });

  it("refuses a damaged release file", () => {
    running();
    s.write("state/release", "main latest\n");
    const r = s.sh("boot.sh", ["start"]);
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toMatch(/ up /);
  });

  it("goes back to the deployed commit when a deploy was cut off", () => {
    running();
    s.checkout(s.sha2);
    s.write("units/insurance-second.service", "[Unit]\n");
    const r = s.sh("boot.sh", ["start"]);
    expect(r.status, r.out).toBe(0);
    expect(s.head()).toBe(s.sha1);
    expect(s.has("units/insurance-second.service")).toBe(false);
    expect(r.calls).toContain(`ENGINE_IMAGE=${img(s.sha1)} compose`);
  });

  it("pulls the image again, by digest, when the local one is gone or another", () => {
    running();
    s.write(`images/${img(s.sha1).replace(/[/:@]/g, "_")}`, `registry/insurance-app-engine@${DIGEST2}\n`);
    const r = s.sh("boot.sh", ["start"]);
    expect(r.status, r.out).toBe(0);
    expect(r.calls).toContain(`insurance-app-engine@${DIGEST1}`);
  });

  it("down removes containers and keys and keeps every volume", () => {
    running();
    s.write("run/keys.env", "x");
    const r = s.sh("boot.sh", ["down"]);
    expect(r.status).toBe(0);
    expect(s.has("containers") || s.has("run/keys.env")).toBe(false);
    expect(r.calls).not.toMatch(/--volumes| -v\b|volume rm/);
  });
});

describe("install.sh and the systemd units", { timeout: 90_000 }, () => {
  const units = path.join(DIR, "systemd");
  const unit = (name: string) => readFileSync(path.join(units, name), "utf8").replace(/^#.*$/gm, "");

  it("installs every unit, is safe to repeat, and never resets the day's count", () => {
    s = new FakeServer();
    s.checkout(s.sha1);
    expect(s.sh("install.sh").status).toBe(0);
    expect(readdirSync(s.units).sort()).toEqual(readdirSync(units).sort());
    expect(onTime()).toBe("");
    s.write("state/on-time", `${DAY} 300\n`);
    expect(s.sh("install.sh").status).toBe(0);
    expect(onTime()).toBe(`${DAY} 300\n`);
    const calls = s.read("systemctl-calls");
    expect(calls).toContain("daemon-reload");
    expect(calls).toMatch(/^enable .*insurance-idle-stop\.timer/m);
    expect(calls).toMatch(/^start .*insurance-idle-stop\.timer/m);
    expect(calls).not.toMatch(/^start .*insurance-engine\.service/m); // a deploy or the next boot starts it
    s.remove("state/on-time");
    s.sh("install.sh");
    expect(existsSync(path.join(s.state, "on-time"))).toBe(false); // missing = used up, not zero
  });

  it("every script a unit starts exists and is executable", () => {
    for (const f of readdirSync(units)) {
      for (const m of unit(f).matchAll(/=\/opt\/insurance-app\/repo\/infra\/engine-vps\/(\S+)/g)) {
        expect(statSync(path.join(DIR, m[1])).mode & 0o111, `${f}: ${m[1]}`).not.toBe(0);
      }
    }
  });

  it("the containers go before Docker does, also when the engine never started", () => {
    const cleanup = unit("insurance-engine-cleanup.service");
    expect(cleanup).toMatch(/After=docker\.service/); // stops in the reverse order
    expect(cleanup).toMatch(/RemainAfterExit=yes/);
    expect(cleanup).toMatch(/ExecStop=\S+\/boot\.sh down/);
    expect(cleanup).not.toMatch(/insurance-engine\.service/);
    expect(unit("insurance-engine.service")).toMatch(/After=.*insurance-engine-cleanup\.service/);
  });

  it("the timer runs every minute on the monotonic clock, apart from the engine's fate", () => {
    const timer = unit("insurance-idle-stop.timer");
    expect(timer).toMatch(/OnBootSec=1min/);
    expect(timer).toMatch(/OnUnitActiveSec=1min/);
    expect(timer).not.toMatch(/OnCalendar/);
    expect(unit("insurance-idle-stop.service")).not.toMatch(/Requires|BindsTo|After/);
  });
});

it("the scripts and the engine agree on the names of the signs", () => {
  running();
  const activity = readFileSync(path.resolve(DIR, "../../engine/app/core/activity.py"), "utf8");
  const scripts = ["lib.sh", "idle-stop.sh"].map((f) => readFileSync(path.join(DIR, f), "utf8")).join("\n");
  for (const name of ["job.lock", "last-request", "last-job"]) {
    expect(activity).toContain(`"${name}"`);
    expect(scripts).toContain(`/${name}"`);
  }
  expect(readFileSync(path.join(DIR, "docker-compose.yml"), "utf8")).toMatch(/ENGINE_ACTIVITY_DIR: \/engine\/state\n/);
});
