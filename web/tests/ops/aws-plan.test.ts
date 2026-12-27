// What the main AWS stack may hold (002 T008, FR-003, FR-006). CI has no AWS access, so this reads
// the Terraform files and runs infra.sh against fake plans; infra.sh makes the same check on the
// real plan in GitHub, before the owner is asked to approve anything.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const TF = path.join(REPO, "infra/terraform");
const read = (p: string) => readFileSync(path.join(REPO, p), "utf8");
const files = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".tf"))
    .map((f) => readFileSync(path.join(dir, f), "utf8").replace(/^\s*#.*$/gm, ""))
    .join("\n");
const aws = { engine: files(path.join(TF, "modules/engine-aws")), uploads: files(path.join(TF, "modules/uploads-s3")), monitoring: files(path.join(TF, "modules/monitoring")) };
const all = [files(TF), ...Object.values(aws)].join("\n");
const allowed = read("infra/terraform/allowed-resources.txt").split("\n").filter((l) => l && !l.startsWith("#"));

describe("the main AWS stack", () => {
  it("uses exactly the allowed resource types, and never the forbidden ones", () => {
    const used = new Set([...all.matchAll(/^resource "(\w+)"/gm)].map((m) => m[1]));
    expect([...used].sort()).toEqual([...allowed].sort());
    for (const t of allowed) expect(t).not.toMatch(/eks|rds|_db_|nat_gateway|launch_template|autoscaling|spot|_lb$|iam_user|access_key|key_pair|budgets_budget$/);
  });

  it("opens ports 443 and 80 and nothing else; no SSH key", () => {
    expect(aws.engine).toContain("for_each = { https = 443, http = 80 }");
    expect(all.match(/resource "aws_vpc_security_group_ingress_rule"/g)).toHaveLength(1);
    expect(all).not.toMatch(/^\s*ingress\s*[{=]|key_name/m);
  });

  it("the server is small, cannot bill extra CPU, and stops instead of being deleted", () => {
    expect(aws.engine).toMatch(/instance_type\s+= "t3\.medium"/);
    expect(aws.engine).toMatch(/cpu_credits = "standard"/);
    expect(aws.engine).toMatch(/instance_initiated_shutdown_behavior = "stop"/);
    expect(aws.engine).toMatch(/http_tokens\s+= "required"/);
    expect(aws.engine).toMatch(/encrypted\s+= true/);
    expect(all.match(/resource "aws_instance"/g)).toHaveLength(1);
  });

  it("every role carries the boundary", () => {
    const roles = [...all.matchAll(/^resource "aws_iam_role" [\s\S]*?^}/gm)].map((m) => m[0]);
    expect(roles).toHaveLength(2);
    for (const r of roles) expect(r).toMatch(/permissions_boundary\s+= var\.boundary_arn/);
  });

  it("the server can decrypt its three stored keys and nothing else; the web role only wakes the disk", () => {
    const names = ["ENGINE_SERVICE_TOKEN", "ENGINE_ANTHROPIC_API_KEY", "ENGINE_GEMINI_PAID_API_KEY"];
    expect(read("infra/engine-vps/lib.sh")).toContain(`KEY_NAMES="${names.join(" ")}"`);
    expect([...aws.engine.matchAll(/"kms:(\w+)/g)].map((m) => m[1])).toEqual(["Decrypt", "ViaService", "EncryptionContext"]);
    expect(aws.engine).toMatch(new RegExp(`"kms:EncryptionContext:PARAMETER_ARN" = \\[\\s+for name in \\["${names.join('", "')}"\\] :`));

    // the ceiling in bootstrap: the same three, and disk keys only through EC2
    const boundary = JSON.parse(read("infra/terraform/bootstrap/policies/boundary.json.tftpl")) as { Statement: { Action?: string | string[]; Condition?: unknown }[] };
    const kms = boundary.Statement.filter((s) => [s.Action ?? []].flat().some((a) => a.startsWith("kms:")));
    expect(kms.map((s) => s.Condition)).toEqual([
      {
        StringEquals: {
          "kms:ViaService": "ssm.us-east-2.amazonaws.com",
          "kms:EncryptionContext:PARAMETER_ARN": names.map((n) => `arn:aws:ssm:us-east-2:\${account}:parameter/insurance-app/${n}`),
        },
      },
      { StringEquals: { "kms:ViaService": "ec2.us-east-2.amazonaws.com" } },
      { StringEquals: { "kms:ViaService": "ec2.us-east-2.amazonaws.com" }, Bool: { "kms:GrantIsForAWSResource": "true" } },
    ]);
    expect(aws.uploads).not.toContain("GenerateDataKey");
  });

  it("the web role reaches its database and has no other Amplify right, in the role and in its ceiling (D-149)", () => {
    const boundary = JSON.parse(read("infra/terraform/bootstrap/policies/boundary.json.tftpl")) as { Statement: { Action?: string | string[]; Resource?: unknown }[] };
    const amplify = boundary.Statement.filter((s) => [s.Action ?? []].flat().some((a) => a.startsWith("amplifygen3:")));
    expect(amplify.map((s) => [s.Action, s.Resource])).toEqual([
      ["amplifygen3:Connect", "arn:aws:amplifygen3:us-east-2:${account}:app/*/environment/*/branch/*"],
    ]);
    expect([...all.matchAll(/"amplifygen3:(\w+)"/g)].map((m) => m[1])).toEqual(["Connect"]);
    // the role itself is narrower than its ceiling: this app's production only
    expect(aws.uploads).toContain('"arn:aws:amplifygen3:us-east-2:${var.account_id}:app/insurance-simplified/environment/production/branch/*"');
    expect(aws.uploads).toContain('"aws:SourceArn" = "arn:aws:amplifygen3:us-east-2:${var.account_id}:app/insurance-simplified/environment/*"');
  });

  it("uploads are private, encrypted, unversioned, and go by themselves after a day", () => {
    for (const k of ["block_public_acls", "block_public_policy", "ignore_public_acls", "restrict_public_buckets"]) expect(aws.uploads).toMatch(new RegExp(`${k}\\s+= true`));
    expect(aws.uploads).toContain('prefix = "sessions/"');
    expect(aws.uploads).toMatch(/expiration \{\s+days = 1\s/);
    expect(aws.uploads).toMatch(/allowed_origins = \[var\.site_origin\]/);
  });

  it("the web role is for AWS Amplify only, and can only start one server", () => {
    expect(aws.uploads.match(/Principal = .*/g)).toEqual(['Principal = { Service = "amplifygen3.amazonaws.com" }']);
    expect(all).not.toContain("StringLike");
    const ec2 = [...aws.uploads.matchAll(/"ec2:(\w+)"/g)].map((m) => m[1]);
    expect(ec2.sort()).toEqual(["DescribeInstances", "StartInstances"]);
    expect(aws.uploads).toContain('Action = "ec2:StartInstances", Resource = var.engine_instance_arn');
  });

  it("stops at $14 in both ways, on the owner's budget, which it only reads", () => {
    expect(all).toMatch(/stop_at_usd\s+= 14/);
    expect(aws.engine).toContain('"STOP_EC2_INSTANCES"');
    expect(aws.uploads).toContain("policy/insurance-boot-no-wake");
    expect(all.match(/approval_model\s+= "AUTOMATIC"/g)).toHaveLength(2);
    expect(all).toContain('data "aws_budgets_budget" "monthly"');
  });

  it("gets the alert address from the workflow's secret: the budget lookup never returns it", () => {
    expect(all).not.toMatch(/\.notification\b/);
    expect(all).toMatch(/email\s+= var\.alert_email/);
    for (const v of all.matchAll(/^variable "alert_email" \{[\s\S]*?^\}/gm)) expect(v[0]).toMatch(/sensitive\s+= true/);
    const wf = read(".github/workflows/infra.yml");
    expect(wf.match(/ALERT_EMAIL/g)).toHaveLength(1);
    expect(wf).toContain("TF_VAR_alert_email: ${{ secrets.ALERT_EMAIL }}");
  });

  it("names the dashboard as the deployer role allows", () => {
    const name = aws.monitoring.match(/dashboard_name = "([^"]+)"/)![1];
    const prefix = read("infra/terraform/bootstrap/policies/deployer.json.tftpl").match(/dashboard\/([\w-]+)\*/)![1];
    expect(name.startsWith(prefix), `${name} is outside ${prefix}*`).toBe(true);
  });

  it("keeps logs 14 days and alerts at the contract's numbers", () => {
    expect(aws.monitoring).toMatch(/retention_in_days = 14/);
    expect(aws.monitoring).toContain("requests >= 20");
    expect(aws.monitoring).toMatch(/threshold\s+= 5\n/);
    expect(aws.monitoring).toMatch(/threshold\s+= 300\n/);
    expect(aws.monitoring).toMatch(/threshold\s+= 72\n/);
  });
});

describe("infra.sh and the allowed list", () => {
  const work = mkdtempSync(path.join(tmpdir(), "aws-plan-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const calls = path.join(work, "calls");
  const fake = (name: string, body: string) => {
    writeFileSync(path.join(work, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${calls}"\n${body}\n`);
    chmodSync(path.join(work, name), 0o755);
  };
  fake("aws", "exit 0");
  fake("terraform", `case "$2" in plan) for a in "$@"; do case "$a" in -out=*) echo saved > "\${a#-out=}";; esac; done; exit 2;; show) echo "$FAKE_SHOW";; esac`);
  const plan = (changes: { type: string; mode?: string; actions?: string[] }[]) => {
    writeFileSync(calls, "");
    writeFileSync(path.join(work, "out"), "");
    const FAKE_SHOW = JSON.stringify({
      resource_changes: changes.map((c) => ({ address: `${c.type}.x`, mode: c.mode ?? "managed", type: c.type, change: { actions: c.actions ?? ["create"] } })),
    });
    const r = spawnSync("bash", [path.join(REPO, "infra/ops/infra.sh"), "plan", "apply"], {
      cwd: REPO,
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: `${work}:${process.env.PATH}`, RUNNER_TEMP: work, GITHUB_OUTPUT: path.join(work, "out"), GITHUB_RUN_ID: "7", STATE_BUCKET: "state", FAKE_SHOW },
    });
    return { code: r.status, log: r.stdout + r.stderr, calls: readFileSync(calls, "utf8"), out: readFileSync(path.join(work, "out"), "utf8") };
  };

  it("offers a plan of allowed types for approval; a lookup is not a resource", () => {
    const r = plan([{ type: "aws_vpc" }, { type: "aws_ssm_parameter", mode: "data", actions: ["read"] }]);
    expect(r.code, r.log).toBe(0);
    expect(r.out).toContain("changes=true");
  });

  it.each(["aws_nat_gateway", "aws_db_instance", "aws_eks_cluster", "aws_iam_role_policy_attachment", "vercel_project"])(
    "refuses a plan with %s: nothing is saved, so nothing can be approved",
    (type) => {
      const r = plan([{ type: "aws_vpc" }, { type }]);
      expect(r.code).toBe(1);
      expect(r.log).toContain(type);
      expect(r.calls).not.toContain("s3 cp");
      expect(r.out).toBe("");
    },
  );
});

// The metric filters read what the engine and the server write (T018, T019): the names must match,
// or the dashboard stays empty and the error alarm never fires.
describe("metric filters and the log lines they read", () => {
  const filters = [...aws.monitoring.matchAll(/^\s+(\w+)\s+= \{ groups = \[(.*?)\], pattern = "(.*)", value = "(.*?)", metric/gm)].map(
    ([, name, groups, pattern, value]) => ({ name, groups, pattern: pattern.replaceAll('\\"', '"'), value }),
  );
  const engineFields = [...read("engine/app/core/metrics.py").match(/^FIELDS = \((.*)\)$/m)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]);

  it("use only fields and kinds that exist", () => {
    expect(filters.map((f) => f.name)).toEqual(["requests", "errors", "duration", "documents", "document_cost", "ai_month"]);
    for (const f of filters) {
      const fields = [...`${f.pattern} ${f.value}`.matchAll(/\$\.(\w+)/g)].map((m) => m[1]);
      const kind = f.pattern.match(/\$\.metric = "(\w+)"/)![1];
      if (f.groups === '"host"') {
        expect(read("infra/engine-vps/lib.sh")).toContain(String.raw`{\"metric\":\"${kind}\",\"usd\":$usd}`);
        expect(fields).toEqual(["metric", "usd"]);
      } else {
        expect(read("engine/app/core/metrics.py")).toMatch(new RegExp(`Literal\\[.*"${kind}"`));
        for (const field of fields) expect(engineFields).toContain(field);
      }
    }
  });

  it("containers write to log groups that Terraform makes", () => {
    const used = new Set([...read("infra/engine-vps/docker-compose.yml").matchAll(/awslogs-group: \/insurance-app\/(\w+)/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(["caddy", "engine", "worker"]);
    for (const g of [...used, "host"]) expect(aws.monitoring).toContain(`"${g}"`);
  });

  it("only the server itself can use its AWS identity, no container", () => {
    expect(aws.engine).toMatch(/http_put_response_hop_limit = 1\b/);
  });
});
