import { NextResponse } from "next/server";
import { engineHealth, type EngineHealth } from "@/app/lib/engine/wake";
import { isAmplify, resolveDatabase } from "@/app/lib/db/rest";
import { getDefaultObjectStore, isObjectStoreConfigured, objectStoreProvider } from "@/app/lib/storage/objects";
import { S3ObjectStore } from "@/app/lib/storage/s3-objects";

// "off": the AI model is intentionally not configured (light mode: neither LLM_BASE_URL nor
// LLM_API_KEY is set). Nothing in the demo needs it, so it never fails readiness; one of the
// two set without the other is a misconfiguration and stays "unconfigured".
// The engine alone may also be "asleep" or "waking" (002 US2): both are healthy, and asking here
// never wakes it. "wake_failed": a wake was asked for and nothing answered within 10 minutes.
// "checked_hourly": the AWS database sleeps when unused and has 100 free hours of work a month. The
// 15-minute health alert asks this route, and asking the database each time would use them up and pause
// it (D-149). The hourly deletion job reads it instead, and that job fails when it doesn't answer.
type Check = "reachable" | "unreachable" | "unconfigured" | "off" | "checked_hourly" | EngineHealth;

async function withTimeout(path: string, init: RequestInit, ms = 3000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(path, { ...init, cache: "no-store", signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function supabaseHeaders(key: string): Record<string, string> {
  return { apikey: key, authorization: `Bearer ${key}` };
}

async function checkDatabase(): Promise<Check> {
  if ((process.env.DATABASE_PROVIDER ?? "").trim() !== "") {
    const database = resolveDatabase();
    if (!database) return "unconfigured";
    if (isAmplify(database)) return "checked_hourly";
  }
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) return "unconfigured";
  try {
    const res = await withTimeout(`${url}/rest/v1/`, { headers: supabaseHeaders(key) });
    await res.body?.cancel().catch(() => undefined);
    return res.ok ? "reachable" : "unreachable";
  } catch {
    return "unreachable";
  }
}

/** S3 with the web app's own role: the whole way is tried, the role's sign-in included. */
async function checkS3(ms = 3000): Promise<Check> {
  try {
    const store = getDefaultObjectStore();
    if (!(store instanceof S3ObjectStore)) return "unconfigured";
    const signal = AbortSignal.timeout(ms);
    const late = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("timeout"))));
    await Promise.race([store.check(signal), late]);
    return "reachable";
  } catch {
    return "unreachable";
  }
}

/** The store the uploads use (OBJECT_STORE_PROVIDER), never another one. */
async function checkStorage(): Promise<Check> {
  if (!isObjectStoreConfigured()) return "unconfigured";
  if (objectStoreProvider() === "s3") return checkS3();
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;
  if (!url || !key || !bucket) return "unconfigured";
  try {
    const res = await withTimeout(`${url}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      headers: supabaseHeaders(key),
    });
    await res.body?.cancel().catch(() => undefined);
    return res.ok ? "reachable" : "unreachable";
  } catch {
    return "unreachable";
  }
}

async function checkLlm(): Promise<Check> {
  const base = process.env.LLM_BASE_URL?.replace(/\/$/, "");
  const key = process.env.LLM_API_KEY;
  if (!base && !key) return "off";
  if (!base || !key) return "unconfigured";
  try {
    // Authenticated model listing checks endpoint reachability without
    // generating text or incurring inference work.
    const res = await withTimeout(`${base}/models`, {
      headers: { authorization: `Bearer ${key}` },
    });
    await res.body?.cancel().catch(() => undefined);
    return res.ok ? "reachable" : "unreachable";
  } catch {
    return "unreachable";
  }
}

async function checkEngine(): Promise<Check> {
  // The engine's unauthenticated readiness probe: no document, no model call.
  return process.env.ENGINE_URL ? engineHealth() : "unconfigured";
}

export async function GET() {
  // No embeddings check: upload stopped embedding on 2026-11-29 and nothing else
  // embeds, so EMBEDDING_* is not a dependency (it is ignored when set). No pgvector
  // check either (§4 #37): nothing writes or reads chunks.embedding since D-059, so
  // readiness does not depend on the column a later migration drops.
  const [database, storage, engine, llm] = await Promise.all([
    checkDatabase(),
    checkStorage(),
    checkEngine(),
    checkLlm(),
  ]);
  // the old site keeps its name for this check, so its alerts read as before
  const checks = { [process.env.DATABASE_PROVIDER?.trim() === "amplify" ? "database" : "supabase"]: database, storage, engine, llm };
  const ready =
    (database === "reachable" || database === "checked_hourly") &&
    storage === "reachable" &&
    (engine === "reachable" || engine === "asleep" || engine === "waking") &&
    (llm === "reachable" || llm === "off");
  return NextResponse.json({ ready, checks }, { status: ready ? 200 : 503 });
}
