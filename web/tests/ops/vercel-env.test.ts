// The web app's production environment on Vercel Hobby (infra/web-vercel/production.env.example):
// names only, server-only (no NEXT_PUBLIC_*), every name actually read by the web code, the
// production guard's own requirements included, and the model keys that must stay off
// production (web LLM, free test providers) not assignable. The Terraform web module refuses
// NEXT_PUBLIC_* names too (infra/terraform/modules/web-vercel/variables.tf).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_RATE_RULES } from "@/app/lib/ops/rate-limit";

const REPO = path.resolve(__dirname, "../../..");
const text = readFileSync(path.join(REPO, "infra/web-vercel/production.env.example"), "utf8");
const lines = text.split("\n").filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l));
const names = lines.map((l) => l.split("=")[0]);
const required = names.slice(0, names.indexOf("OPS_RATE_WINDOW_SECONDS"));

/** Every env name the web app or the middleware reads (static access). */
const read = new Set(
  execFileSync("git", ["-C", path.join(REPO, "web"), "grep", "-ohE", "env\\.[A-Z][A-Z0-9_]+", "--", "app", "middleware.ts"], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
    .map((m) => m.replace(/^env\./, "")),
);

describe("Vercel production env names", () => {
  it("lists names only, none NEXT_PUBLIC_", () => {
    for (const l of lines) expect(l, "no value committed").toMatch(/^[A-Z][A-Z0-9_]*=$/);
    for (const n of names) expect(n.startsWith("NEXT_PUBLIC_")).toBe(false);
    expect(new Set(names).size).toBe(names.length);
  });

  it("every listed name is read by the web code", () => {
    for (const n of names) {
      // env[`OPS_RATE_${p}_PER_IP`] for every bucket rateRulesFromEnv reads (compare: owner #66)
      const buckets = Object.keys(DEFAULT_RATE_RULES).map((b) => b.toUpperCase()).join("|");
      const dynamic = new RegExp(`^OPS_RATE_(${buckets})_PER_(IP|SESSION)$`).test(n);
      expect(dynamic || read.has(n), n).toBe(true);
    }
  });

  it("requires what the production guard, jobs and sweep need", () => {
    for (const n of [
      "SUPABASE_URL",
      "SUPABASE_SECRET_KEY",
      "SUPABASE_STORAGE_BUCKET",
      "ENGINE_URL",
      "ENGINE_SERVICE_TOKEN",
      "ENGINE_JOBS",
      "CRON_SECRET",
      "OPS_COUNTER_STORE",
      "OPS_DAILY_SPEND_CAP_USD",
      "OPS_MONTHLY_SPEND_CAP_USD",
    ]) {
      expect(required, n).toContain(n);
    }
  });

  it("names the S3 settings, and never an AWS key", () => {
    for (const n of ["OBJECT_STORE_PROVIDER", "S3_BUCKET", "AWS_REGION", "AWS_ROLE_ARN"]) expect(required, n).toContain(n);
    for (const n of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) {
      expect(names).not.toContain(n);
      expect(read.has(n), n).toBe(false);
      expect(text, `${n} is documented as never`).toContain(n);
    }
  });

  it("does not offer the web LLM or the free test providers' keys", () => {
    for (const n of ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL", "GEMINI_API_KEY", "GROQ_API_KEY", "LANGFUSE_SECRET_KEY"]) {
      expect(names).not.toContain(n);
      expect(text, `${n} is documented as unset`).toContain(n);
    }
  });

  it("the web reads no NEXT_PUBLIC_ variable at all", () => {
    expect([...read].filter((n) => n.startsWith("NEXT_PUBLIC_"))).toEqual([]);
  });
});
