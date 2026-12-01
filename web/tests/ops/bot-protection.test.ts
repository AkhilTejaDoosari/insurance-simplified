// Bot protection (P8, §4 #13): the Vercel Bot Protection managed ruleset on the web project
// (infra/terraform/modules/web-vercel/main.tf; all plans, no new service or dependency).
// Static checks: the ruleset is on (challenge by default); the only bypasses are the
// internal routes (each authenticates with its own bearer secret, checked here) and the
// daily check's secret header (only when a token is set, at least 32 characters).
import { readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const mod = path.join(REPO, "infra/terraform/modules/web-vercel");
const main = readFileSync(path.join(mod, "main.tf"), "utf8");
const vars = readFileSync(path.join(mod, "variables.tf"), "utf8");
const rootVars = readFileSync(path.join(REPO, "infra/terraform/variables.tf"), "utf8");

describe("Vercel bot protection (Terraform)", () => {
  it("turns the Bot Protection managed ruleset on, challenge by default", () => {
    expect(main).toMatch(/resource "vercel_firewall_config" "web"/);
    expect(main).toMatch(/managed_rulesets \{\s*bot_protection \{\s*action = var\.bot_protection_action\s*active = true/);
    expect(vars).toMatch(/variable "bot_protection_action"[\s\S]*?default\s+= "challenge"/);
    expect(rootVars).toMatch(/variable "bot_protection_action"[\s\S]*?default\s+= "challenge"/);
  });

  it("bypasses only /api/internal/ and the daily check's secret header", () => {
    const bypasses = [...main.matchAll(/action = "bypass"/g)].length;
    expect(bypasses).toBe(2);
    expect(main).toMatch(/type\s+= "path"\s*op\s+= "pre"\s*value = "\/api\/internal\/"/);
    expect(main).toMatch(/for_each = var\.ops_check_token == null \? \[\] : \[1\]/);
    expect(main).toMatch(/type\s+= "header"\s*key\s+= "x-ops-check"\s*op\s+= "eq"\s*value = var\.ops_check_token/);
    expect(vars).toMatch(/length\(coalesce\(var\.ops_check_token, ""\)\) >= 32/);
    expect(vars).toMatch(/variable "ops_check_token"[\s\S]*?sensitive\s+= true/);
  });

  it("every bypassed internal route authenticates with its own bearer secret", () => {
    const routes = execFileSync("git", ["-C", path.join(REPO, "web"), "ls-files", "app/api/internal/**/route.ts"], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean);
    expect(routes.length).toBeGreaterThan(0);
    for (const r of routes) {
      const src = readFileSync(path.join(REPO, "web", r), "utf8");
      expect(/CRON_SECRET|serviceTokenError/.test(src), r).toBe(true);
    }
  });
});
