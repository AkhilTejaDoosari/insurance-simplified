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

/** The numbers stated as "# limit: <number>" on the line directly above a name. */
function limits(file: string): Record<string, string> {
  const rows = readFileSync(path.join(REPO, file), "utf8").split("\n");
  const found: Record<string, string> = {};
  rows.forEach((row, i) => {
    if (!row.startsWith("# limit:")) return;
    const value = row.match(/^# limit: (\d+(?:\.\d+)?)$/)?.[1];
    const name = rows[i + 1]?.match(/^([A-Z][A-Z0-9_]*)=$/)?.[1];
    expect(value && name, `${file}: "${row}" needs a number, and a name directly under it`).toBeTruthy();
    found[name!] = value!;
  });
  return found;
}

describe("the owner's limits (FR-004, D-138, D-157)", () => {
  const web = limits("infra/web-vercel/production.env.example");
  const engine = limits("infra/engine-vps/providers/direct.env.example");

  it("the web's: $2 a day, $0.30 a document, 5 documents per visitor and day", () => {
    expect(web).toMatchObject({
      OPS_DAILY_SPEND_CAP_USD: "2",
      OPS_COST_ENGINE_DOCUMENT_USD: "0.30",
      OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY: "5",
    });
  });

  it("the engine's: $15 a month, $2 a day, $0.30 a document, and the live settings carry the same but for the test period's day", () => {
    expect(engine).toEqual({
      ENGINE_MONTHLY_SPEND_CAP_USD: "15",
      ENGINE_SPEND_CAP_USD: "2",
      ENGINE_DOCUMENT_COST_CAP_USD: "0.30",
    });
    const live = readFileSync(path.join(REPO, "infra/engine-vps/live.settings"), "utf8");
    // D-157: the day is lifted to the month for the test period only; back to the same "2" before the public release
    for (const [name, value] of Object.entries({ ...engine, ENGINE_SPEND_CAP_USD: "15" })) {
      expect(live.match(new RegExp(`^${name}=(.*)$`, "m"))?.[1], name).toBe(value);
    }
  });

  it("fit together: document within day within month, and one document costs the same on both sides", () => {
    const [document, day, month] = ["DOCUMENT_COST_CAP", "SPEND_CAP", "MONTHLY_SPEND_CAP"].map((n) => Number(engine[`ENGINE_${n}_USD`]));
    expect(document).toBeGreaterThan(0);
    expect(document).toBeLessThan(day);
    expect(day).toBeLessThan(month);
    expect(web.OPS_COST_ENGINE_DOCUMENT_USD).toBe(engine.ENGINE_DOCUMENT_COST_CAP_USD);
    expect(web.OPS_DAILY_SPEND_CAP_USD).toBe(engine.ENGINE_SPEND_CAP_USD);
  });
});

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
      "DATABASE_PROVIDER",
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
    for (const n of ["OBJECT_STORE_PROVIDER", "S3_BUCKET", "AWS_REGION", "ENGINE_SLEEPS"]) expect(required, n).toContain(n);
    for (const n of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]) {
      expect(names).not.toContain(n);
      // D-149: AWS's runtime puts the role's short-lived access under these two names. Only the database
      // signature reads them, and it refuses a stored key (tests/unit/db-aws-signature.test.ts).
      const readers = execFileSync("git", ["-C", path.join(REPO, "web"), "grep", "-lwE", `env\\.${n}`, "--", "app", "middleware.ts"], { encoding: "utf8" });
      expect(readers.trim(), n).toBe("app/lib/db/aws-signature.ts");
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
