#!/usr/bin/env node
// Daily test upload (P8; P9 gate "daily test upload passes 7 days running").
//
// Uploads ONE public synthetic fixture (web/tests/fixtures/plan-a.pdf, generated, in git -
// never a real insurance PDF) to the deployed app exactly as the browser does, asks for a
// read WITHOUT cloud consent (local readers only: no model call, nothing reserved, nothing
// spent), wakes the engine if its server sleeps (002: this also proves once a day that waking works;
// the queued read waits for it), waits until every job has ended, checks the result, then closes the session
// (DELETE /api/upload) and checks it is gone. The session is closed even when a step fails.
//
// Env: APP_BASE_URL (https origin; http only for localhost tests), optional OPS_CHECK_TOKEN
// (sent as x-ops-check so the Vercel firewall bypass rule lets this script through bot
// protection; never printed), DAILY_CHECK_FIXTURE (path), DAILY_CHECK_WAKE_TIMEOUT_S (720: the app
// itself gives up after 10 minutes), DAILY_CHECK_TIMEOUT_S (600, counted once the engine is awake),
// DAILY_CHECK_POLL_MS (3000). APP_BASE_URL unset -> a "skipped" notice and success.
// Output: step names, statuses, counts and seconds only. Node 20+, no dependency.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const fixture = env.DAILY_CHECK_FIXTURE || path.join(here, "../../web/tests/fixtures/plan-a.pdf");
const timeoutMs = Number(env.DAILY_CHECK_TIMEOUT_S || 600) * 1000;
const wakeTimeoutMs = Number(env.DAILY_CHECK_WAKE_TIMEOUT_S || 720) * 1000;
const pollMs = Number(env.DAILY_CHECK_POLL_MS || 3000);
const started = Date.now();
const secs = () => ((Date.now() - started) / 1000).toFixed(1);
const say = (msg) => console.log(`[${secs()}s] ${msg}`);

class CheckFailed extends Error {}
const fail = (msg) => {
  throw new CheckFailed(msg);
};

function origin(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail("APP_BASE_URL is not a URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) fail("APP_BASE_URL must start with https://");
  return u.origin;
}

async function main() {
  if (!env.APP_BASE_URL) {
    console.log("::notice title=Daily test upload skipped::APP_BASE_URL variable is not configured.");
    return 0;
  }
  const base = origin(env.APP_BASE_URL);
  const pdf = await readFile(fixture);
  if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") fail("the fixture is not a PDF");

  let cookie = "";
  const headers = (extra = {}) => ({
    ...(cookie ? { cookie } : {}),
    ...(env.OPS_CHECK_TOKEN ? { "x-ops-check": env.OPS_CHECK_TOKEN } : {}),
    ...extra,
  });
  const call = async (method, route, init = {}) => {
    const res = await fetch(`${base}${route}`, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(120_000),
      ...init,
      headers: headers(init.headers),
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body, res };
  };

  /** Wakes the engine and waits until it answers. An app from before 002 has no such route. */
  const wakeEngine = async () => {
    const until = Date.now() + wakeTimeoutMs;
    let method = "POST";
    let asks = 0;
    for (;;) {
      if (method === "POST" && ++asks > 3) fail("the engine did not wake: it stays asleep");
      const w = await call(method, "/api/engine/wake", { cache: "no-store" });
      const state = w.body?.state;
      if (w.status === 404 && method === "POST") return say("no wake route: the engine is always on");
      if (w.status !== 200) fail(`the wake answered ${w.status}`);
      if (state === "awake") return say("engine awake");
      if (state === "unavailable") fail("the engine did not wake: unavailable");
      if (state !== "waking" && state !== "asleep") fail("the wake answered no state");
      if (Date.now() > until) fail(`the engine did not wake within ${wakeTimeoutMs / 1000}s`);
      await new Promise((r) => setTimeout(r, pollMs));
      // asleep: it was still stopping before and can be started now
      method = state === "asleep" ? "POST" : "GET";
    }
  };

  let sessionId = "";
  try {
    // 1. upload, as the browser does (multipart field "documents")
    const form = new FormData();
    form.append("documents", new Blob([pdf], { type: "application/pdf" }), "daily-check-plan-a.pdf");
    const up = await call("POST", "/api/upload", { body: form });
    // keep what is needed to close the session before judging the answer
    const cap = (up.res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("sid_cap="));
    if (cap) cookie = cap.split(";")[0];
    if (typeof up.body?.sessionId === "string") sessionId = up.body.sessionId;
    if (up.status < 200 || up.status > 201 || !sessionId) fail(`upload answered ${up.status}`);
    if (!cookie) fail("upload set no session cookie");
    say("upload ok");

    // 2. read without cloud consent: local readers only, never a paid call
    const sid = encodeURIComponent(sessionId);
    const ex = await call("POST", "/api/extract", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, cloudConsent: false }),
    });
    let documents;
    if (ex.status === 200) {
      documents = ex.body?.engine?.documents;
      say("read ok (synchronous)");
    } else if (ex.status === 202) {
      say(`read queued: ${ex.body?.jobs?.length ?? 0} job(s)`);
      await wakeEngine();
      const awakeAt = Date.now();
      for (;;) {
        if (Date.now() - awakeAt > timeoutMs) fail(`jobs did not end within ${timeoutMs / 1000}s`);
        await new Promise((r) => setTimeout(r, pollMs));
        const j = await call("GET", `/api/jobs/${sid}`, { cache: "no-store" });
        if (j.status !== 200) fail(`job status answered ${j.status}`);
        if (!j.body?.done) continue;
        const statuses = (j.body.jobs ?? []).map((x) => x.status);
        if (!statuses.length || statuses.some((s) => s !== "completed")) fail(`jobs ended as ${statuses.join(",") || "nothing"}`);
        documents = j.body.engine?.documents;
        say(`jobs completed: ${statuses.length}`);
        break;
      }
    } else {
      fail(`read answered ${ex.status}`);
    }

    // 3. the result: one document, its pages read, facts or open items listed, no spend
    if (!Array.isArray(documents) || documents.length !== 1) fail(`expected 1 document, got ${documents?.length ?? 0}`);
    const [doc] = documents;
    if (!(doc.pages >= 1)) fail("the document has no pages");
    const facts = Array.isArray(doc.facts) ? doc.facts.length : -1;
    const open = Array.isArray(doc.openItems) ? doc.openItems.length : -1;
    if (facts < 0 || open < 0 || facts + open === 0) fail("the result lists neither facts nor open items");
    if (doc.checksIncomplete === true || doc.checksBusy === true) fail("a read without consent reported model checks");
    say(`result ok: pages ${doc.pages}, facts ${facts}, open items ${open}`);
  } finally {
    // 4. close the session whatever happened (the 24-hour sweep is the backstop)
    if (sessionId && cookie) {
      const sid = encodeURIComponent(sessionId);
      const del = await call("DELETE", `/api/upload?sessionId=${sid}`).catch(() => ({ status: 0 }));
      if (del.status !== 200 || del.body?.deleted !== true) {
        console.log(`::error title=Daily test upload::closing the session answered ${del.status}`);
        process.exitCode = 1;
      } else {
        const after = await call("GET", `/api/results/${sid}`).catch(() => ({ status: 0 }));
        if (after.status === 200) {
          console.log("::error title=Daily test upload::the closed session is still readable");
          process.exitCode = 1;
        } else {
          say(`session closed (results now ${after.status})`);
        }
      }
    }
  }
  return process.exitCode ?? 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    const msg = err instanceof CheckFailed ? err.message : `unexpected ${err?.name ?? "error"}: ${err?.message ?? ""}`;
    console.log(`::error title=Daily test upload::${msg}`);
    process.exit(1);
  },
);
