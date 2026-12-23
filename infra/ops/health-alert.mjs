#!/usr/bin/env node
// Health alert (sprint item 8, owner 2026-12-07): every 15 minutes GitHub Actions asks the
// deployed web app for /api/health (the app answers) and /api/ready (Supabase, storage and
// the ENGINE's /ready, all reached from the app: the engine publishes no port). Any failure
// fails the run; the workflow then opens (or comments on) one GitHub issue, which e-mails
// the owner, and closes it once a later run passes. No new service, no document, no model
// call, nothing spent.
//
// The engine's server sleeps when unused (002): "asleep" and "waking" are healthy, and this job only
// looks (GET), so it never wakes it. It learns of a failed wake from /api/ready: the app notes when a
// wake was asked for and when the engine answered; 10 minutes without an answer is engine=wake_failed
// and 503, until a wake works again.
//
// Env: APP_BASE_URL (https origin; http only for localhost tests), optional OPS_CHECK_TOKEN
// (sent as x-ops-check, the Vercel firewall bypass, never printed), HEALTH_TIMEOUT_MS
// (20000: with a sleeping engine /api/ready also asks AWS), HEALTH_ATTEMPTS (2: one retry, so a single dropped request is not an outage).
// APP_BASE_URL unset -> a "skipped" notice and success.
// Output: route, HTTP status and the ready check names with their states only.
const env = process.env;
const timeoutMs = Number(env.HEALTH_TIMEOUT_MS || 20000);
const attempts = Math.max(1, Number(env.HEALTH_ATTEMPTS || 2));

function origin(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
  return u.origin;
}

async function probe(base, route) {
  const headers = { accept: "application/json" };
  if (env.OPS_CHECK_TOKEN) headers["x-ops-check"] = env.OPS_CHECK_TOKEN;
  let last = { ok: false, status: 0, detail: "no answer" };
  for (let i = 0; i < attempts; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(base + route, { headers, cache: "no-store", signal: controller.signal });
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      const checks =
        body && typeof body.checks === "object" && body.checks
          ? Object.entries(body.checks)
              .filter(([k, v]) => /^[a-z_]{1,32}$/.test(k) && typeof v === "string" && /^[a-z_]{1,32}$/.test(v))
              .map(([k, v]) => `${k}=${v}`)
              .join(" ")
          : "";
      last = { ok: res.ok, status: res.status, detail: checks };
      if (res.ok) return last;
    } catch (e) {
      last = { ok: false, status: 0, detail: e?.name === "AbortError" ? "timed out" : "unreachable" };
    } finally {
      clearTimeout(timer);
    }
  }
  return last;
}

const base = env.APP_BASE_URL ? origin(env.APP_BASE_URL) : undefined;
if (env.APP_BASE_URL === undefined || env.APP_BASE_URL === "") {
  console.log("::notice title=Health alert skipped::APP_BASE_URL variable is not configured.");
  process.exit(0);
}
if (!base) {
  console.log("::error title=Health alert::APP_BASE_URL must be an https origin");
  process.exit(1);
}

let failed = false;
for (const route of ["/api/health", "/api/ready"]) {
  const r = await probe(base, route);
  console.log(`${route} ${r.status || "-"} ${r.ok ? "ok" : "FAIL"}${r.detail ? ` (${r.detail})` : ""}`);
  if (!r.ok) {
    failed = true;
    if (/\bengine=wake_failed\b/.test(r.detail)) {
      console.log("::error title=Engine does not wake::a wake was asked for and the engine does not answer within 10 minutes");
    }
    console.log(`::error title=Health alert::${route} answered ${r.status || r.detail}${r.detail && r.status ? ` (${r.detail})` : ""}`);
  }
}
process.exit(failed ? 1 : 0);
