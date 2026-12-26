// AWS changes only from GitHub, after the owner clicks Approve (D-145; 002 T004). Static checks on
// .github/workflows/infra.yml and the bootstrap stack, then infra/ops/infra.sh run with fake
// `terraform` and `aws` on PATH: public logs hold no value, only the approved plan is applied.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../..");
const BOOT = path.join(REPO, "infra/terraform/bootstrap");
const read = (p: string) => readFileSync(path.join(REPO, p), "utf8");
const workflow = read(".github/workflows/infra.yml");
const code = workflow.replace(/^\s*#.*$/gm, "");

/** The text of one job. */
function job(name: string): string {
  const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z]+:\\n|(?![\\s\\S]))`, "m").exec(code);
  expect(m, `job ${name}`).not.toBeNull();
  return m![1];
}

describe("infra.yml", () => {
  it("only the job behind the production environment can use a role that changes AWS", () => {
    expect(job("change")).toMatch(/^    environment: production$/m);
    expect(job("change")).toContain("role/insurance-boot-github-apply");
    expect(job("change")).toContain("role/terraform-deployer");
    for (const name of ["ready", "plan"]) {
      expect(job(name)).not.toMatch(/github-apply|terraform-deployer|github-release|environment:/);
    }
    expect(job("plan").match(/role-to-assume: \S.*$/gm)).toHaveLength(1);
    expect(job("plan")).toContain("role/insurance-boot-github-plan");
  });

  it("stores no AWS key and never publishes the plan file", () => {
    expect(code).not.toMatch(/aws-access-key-id|aws-secret-access-key|AWS_ACCESS_KEY|AWS_SECRET/i);
    expect(code).not.toMatch(/upload-artifact|actions\/cache/);
    const secrets = [...code.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
    expect(new Set(secrets)).toEqual(new Set(["AWS_ACCOUNT_ID", "ALERT_EMAIL"])); // both only so that the public logs mask them
  });

  it("pins every action to a commit", () => {
    const uses = [...code.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
  });

  it("runs for main or by hand only, and is off until it is set up", () => {
    expect(code).toMatch(/^on:\n  push:\n    branches: \[main\]/m);
    expect(code).not.toMatch(/pull_request|workflow_run|repository_dispatch|schedule/);
    expect(job("ready")).toContain("vars.AWS_INFRA_READY");
    expect(job("plan")).toContain("if: needs.ready.outputs.ready == 'true'");
    expect(job("change")).toMatch(/needs: plan/);
  });

  it("gives an identity token only to the jobs that need it, and bootstrap is never run here", () => {
    expect(job("ready")).not.toContain("id-token");
    expect(code.slice(0, code.indexOf("jobs:"))).not.toContain("id-token");
    expect(code).toContain('"!infra/terraform/bootstrap/**"');
    expect(read("infra/ops/infra.sh")).not.toMatch(/terraform\/bootstrap/);
  });
});

describe("bootstrap stack", () => {
  const tf = readdirSync(BOOT)
    .filter((f) => f.endsWith(".tf"))
    .map((f) => readFileSync(path.join(BOOT, f), "utf8").replace(/^\s*#.*$/gm, ""))
    .join("\n");
  type Statement = { Sid: string; Effect: string; Action?: string | string[]; Resource: string | string[]; Condition?: Record<string, Record<string, unknown>> };
  const policy = (name: string): Statement[] =>
    JSON.parse(readFileSync(path.join(BOOT, "policies", `${name}.json.tftpl`), "utf8")).Statement;
  const list = (v: string | string[] | undefined) => (v === undefined ? [] : [v].flat());

  it("trusts exact identities: no wildcard, and no role trusts aws-view", () => {
    expect(tf).not.toMatch(/StringLike|aws-view|user\//);
    expect(tf).toContain('plan    = "${var.github_subject_prefix}:ref:refs/heads/main"');
    expect(tf).toContain('apply   = "${var.github_subject_prefix}:environment:production"');
    expect(tf).toContain('Principal = { AWS = aws_iam_role.github["apply"].arn }');
  });

  it("reads the owner's budget and never manages it", () => {
    expect(tf).toContain('data "aws_budgets_budget" "monthly"');
    expect(tf).not.toMatch(/resource "aws_(budgets_budget"|ce_anomaly)|^import /m);
  });

  it("needs one budget limit of 20 USD; 'monthly' is checked in the runbook, because the provider never fills in time_unit", () => {
    const code = tf.replace(/^\s*#.*$/gm, "");
    expect(code).toContain("length(self.budget_limit) == 1");
    expect(code).toContain('alltrue([for l in self.budget_limit : tonumber(l.amount) == 20 && l.unit == "USD"])');
    expect(code).not.toContain("time_unit");
    const step0 = readFileSync(path.join(REPO, "specs/002-aws-launch/runbook.md"), "utf8").split("## 0. ")[1];
    const check = step0.indexOf("aws budgets describe-budget");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(step0.indexOf("terraform plan"));
  });

  it("keeps key values out of state: write-only, and no plain value", () => {
    const keys = readFileSync(path.join(BOOT, "keys.tf"), "utf8").replace(/^\s*#.*$/gm, "");
    expect(keys).toMatch(/^\s*value_wo\s+= "PLACEHOLDER"$/m);
    expect(keys).toMatch(/ignore_changes\s+= \[value_wo, value_wo_version\]/);
    expect(keys).not.toMatch(/^\s*(value|insecure_value)\s+=/m);
  });

  it("no GitHub role can read or write a key, or leave us-east-2", () => {
    for (const name of ["deployer", "github-plan", "github-release"]) {
      const deny = policy(name).filter((s) => s.Effect === "Deny");
      const keys = deny.find((s) => s.Sid === "DenyKeys")!;
      expect(list(keys.Action)).toEqual(["ssm:GetParameter*", "ssm:PutParameter", "ssm:DeleteParameter*"]);
      expect(list(keys.Resource)).toEqual(["arn:aws:ssm:*:${account}:parameter/insurance-app/*"]);
      const region = deny.find((s) => s.Sid === "DenyOtherRegions")!;
      expect(region.Condition).toEqual({ StringNotEquals: { "aws:RequestedRegion": "us-east-2" } });
    }
  });

  it("no GitHub role can reach bootstrap's own state", () => {
    for (const name of ["deployer", "github-plan", "github-release"]) {
      const state = policy(name).flatMap((s) => (s.Effect === "Allow" ? list(s.Resource) : [])).filter((r) => r.includes("boot-state"));
      // A `*` in the bucket name would also match every path in the bucket.
      for (const r of state) expect(r).toMatch(/^arn:aws:s3:::insurance-boot-state-\$\{account\}(\/(main|plans)\/\*)?$/);
    }
  });

  it("the deployer refuses the never-list and cannot loosen its own limits", () => {
    const deny = policy("deployer").filter((s) => s.Effect === "Deny");
    expect(list(deny.find((s) => s.Sid === "DenyNeverList")!.Action)).toEqual(["eks:*", "rds:*", "ec2:CreateNatGateway"]);
    expect(deny.find((s) => s.Sid === "DenyOtherServerTypes")!.Condition).toEqual({
      StringNotEquals: { "ec2:InstanceType": ["t3.small", "t3.medium"] },
    });
    expect(list(deny.find((s) => s.Sid === "DenyTouchingTheLock")!.Action)).toEqual(
      expect.arrayContaining(["iam:CreatePolicyVersion", "iam:CreateUser", "iam:CreateAccessKey", "budgets:ModifyBudget"]),
    );
    const iamWrites = policy("deployer").filter((s) => s.Effect === "Allow" && list(s.Action).some((a) => /^iam:(?!Get|List)/.test(a)));
    for (const r of iamWrites.flatMap((s) => list(s.Resource))) {
      expect(r).toMatch(/:(role|instance-profile)\/insurance-app-\*$|:role\/insurance-boot-budget-stop$/);
    }
  });

  it("the plan role only reads, and saves plans", () => {
    const writes = policy("github-plan")
      .filter((s) => s.Effect === "Allow")
      .flatMap((s) => list(s.Action))
      .filter((a) => !/^[a-z0-9]+:(Describe|Get|List|View)/.test(a));
    expect(writes).toEqual(["s3:PutObject"]);
    expect(policy("github-plan").find((s) => s.Sid === "SavePlan")!.Resource).toMatch(/\/plans\/\*$/);
  });

  it("the boundary holds us-east-2, with Bedrock in three US Regions only", () => {
    const deny = policy("boundary").filter((s) => s.Effect === "Deny");
    expect(deny.map((s) => s.Condition)).toEqual([
      { StringNotEquals: { "aws:RequestedRegion": "us-east-2" } },
      { StringNotEquals: { "aws:RequestedRegion": ["us-east-1", "us-east-2", "us-west-2"] } },
    ]);
  });
});

describe("infra.sh", () => {
  const work = mkdtempSync(path.join(tmpdir(), "infra-sh-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const calls = path.join(work, "calls");
  const output = path.join(work, "output");
  const stored = path.join(work, "stored-plan");
  const ACCOUNT = "111122223333"; // AWS's documentation account
  const EMAIL = "some.owner+alerts@mail.example.com";
  const fake = (name: string, body: string) => {
    writeFileSync(path.join(work, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${calls}"\n${body}\n`);
    chmodSync(path.join(work, name), 0o755);
  };
  fake(
    "terraform",
    `case "$2" in
  plan) for a in "$@"; do case "$a" in -out=*) echo saved > "\${a#-out=}";; esac; done
        echo 'private-value-xyz'; [ "\${FAKE_PLAN}" = 1 ] && echo 'Error: no access for ${ACCOUNT}, subscriber ${EMAIL}'; exit "\${FAKE_PLAN}";;
  show) echo '{"resource_changes":[{"address":"aws_vpc.main","type":"aws_vpc","change":{"actions":["create"],"after":{"x":"private-value-xyz"}}},{"address":"aws_eip.same","type":"aws_eip","change":{"actions":["no-op"]}}]}';;
  apply) echo 'aws_vpc.main: Creation complete after 1s [id=vpc-private-value-xyz]'; [ "\${FAKE_APPLY:-0}" = 0 ] || echo 'Error: ${ACCOUNT}: Invalid parameter: ${EMAIL}'; echo 'Apply complete! Resources: 1 added.'; exit "\${FAKE_APPLY:-0}";;
esac`,
  );
  fake(
    "aws",
    `case "$1 $2" in
  "s3 cp") [[ "$4" == s3://* ]] && cp "${stored}" "$5" || true;;
  "sts get-caller-identity") echo ${ACCOUNT};;
  "ec2 describe-instances") echo "\${FAKE_IDS:-}";;
esac`,
  );
  beforeEach(() => {
    writeFileSync(calls, "");
    writeFileSync(output, "");
    writeFileSync(stored, "saved\n");
  });
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  const run = (args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync("bash", [path.join(REPO, "infra/ops/infra.sh"), ...args], {
      cwd: REPO,
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: `${work}:${process.env.PATH}`, RUNNER_TEMP: work, GITHUB_OUTPUT: output, GITHUB_RUN_ID: "42", STATE_BUCKET: "state", FAKE_PLAN: "2", ...env },
    });
    return { code: r.status, log: r.stdout + r.stderr, calls: readFileSync(calls, "utf8"), output: readFileSync(output, "utf8") };
  };

  it("prints names and actions, never values, and saves the plan privately", () => {
    const r = run(["plan", "apply"]);
    expect(r.code).toBe(0);
    expect(r.log).toContain("create  aws_vpc.main");
    expect(r.log).not.toMatch(/private-value-xyz|aws_eip.same/);
    expect(r.calls).toMatch(/aws s3 cp --only-show-errors \S+ s3:\/\/state\/plans\/42-1\.tfplan/);
    expect(r.output).toBe(`changes=true\nkey=plans/42-1.tfplan\nsha256=${sha("saved\n")}\n`);
    expect(existsSync(path.join(work, "main.tfplan"))).toBe(false);
  });

  it("asks for no approval when nothing changes, and fails with the title only", () => {
    expect(run(["plan", "apply"], { FAKE_PLAN: "0" }).output).toBe("changes=false\n");
    const r = run(["plan", "apply"], { FAKE_PLAN: "1" });
    expect(r.code).toBe(1);
    expect(r.log).toContain("Error: no access for <account>");
    expect(r.log).not.toMatch(/private-value-xyz|111122223333/);
    expect(r.log).toContain("subscriber <email>");
    expect(r.log).not.toMatch(/owner|@|example\.com/);
  });

  it("plans a removal only when asked", () => {
    expect(run(["plan", "apply"]).calls).not.toContain("-destroy");
    writeFileSync(calls, "");
    expect(run(["plan", "destroy"]).calls).toContain("-destroy");
    expect(run(["plan"]).code).toBe(2);
  });

  it("applies the approved plan and nothing else", () => {
    const approved = { PLAN_KEY: "plans/42-1.tfplan", PLAN_SHA256: sha("saved\n") };
    const ok = run(["apply"], approved);
    expect(ok.code).toBe(0);
    expect(ok.log).toContain("aws_vpc.main: Creation complete");
    expect(ok.log).not.toContain("private-value-xyz");

    for (const env of [{ ...approved, PLAN_SHA256: sha("other") }, { ...approved, PLAN_KEY: "main/x" }, {}] as Record<string, string>[]) {
      writeFileSync(calls, "");
      const r = run(["apply"], env);
      expect(r.code).toBe(1);
      expect(r.calls).not.toMatch(/terraform \S+ apply/);
    }
    expect(run(["apply"], { ...approved, FAKE_APPLY: "1" }).code).toBe(1);
    // An AWS refusal can repeat the alert address or the account number.
    const refused = run(["apply"], { ...approved, FAKE_APPLY: "1" }).log;
    expect(refused).toContain("Error: <account>: Invalid parameter: <email>");
    expect(refused).not.toMatch(/111122223333|owner|@/);
  });

  it("stop blocks waking before it stops the server; resume undoes the block", () => {
    const r = run(["stop"], { FAKE_IDS: "i-1" });
    expect(r.code).toBe(0);
    expect(r.calls.indexOf("attach-role-policy")).toBeGreaterThan(-1);
    expect(r.calls.indexOf("stop-instances")).toBeGreaterThan(r.calls.indexOf("attach-role-policy"));
    expect(run(["stop"]).log).toContain("already stopped");
    writeFileSync(calls, "");
    expect(run(["resume"]).calls).toMatch(/detach-role-policy --role-name insurance-app-web .*insurance-boot-no-wake/);
  });
});
