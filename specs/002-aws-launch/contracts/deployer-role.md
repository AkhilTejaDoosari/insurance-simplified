# Contract: who may do what in AWS

Account: the owner's (number kept out of this file; `<ACCOUNT>` below). Region: us-east-2.

| Identity | Made by | Used for | May change things |
|---|---|---|---|
| `aws-view` (IAM user, no access keys) | owner, by hand | every AWS command on the Mac: `--profile aws-view` | **no, and no role trusts it** |
| `insurance-boot-github-plan` (role) | bootstrap stack | `terraform plan` on `main`, before any approval | no: reads settings and state, and saves the plan file under `plans/` in the state bucket |
| `insurance-boot-github-apply` (role) | bootstrap stack | the job that runs after the owner clicks **Approve** | only by assuming `terraform-deployer`; it has no other permission |
| `terraform-deployer` (role) | bootstrap stack | the main stack | only what is listed below |
| `insurance-boot-github-release` (role) | bootstrap stack | the approved engine release: push the image, wake the server, run `deploy.sh` on it | only those three |
| `insurance-boot-github-web` (role) | bootstrap stack, second apply (T048) | the approved website release: make the Amplify app once, publish, set its settings, go back; set the hourly timer (D-151) | only that app's production and that one timer |
| `insurance-boot-timer` (role) | bootstrap stack, second apply (T048) | the hourly timer: call the website's deletion address | no |
| `akhil-admin` (IAM user, MFA) | owner, by hand | the bootstrap apply, once, after the owner's yes; later bootstrap changes the same way | yes; the owner signs out right after, and it is never stored as a profile |

**No AWS credentials that can change anything live on the Mac.** There is no `deploy` profile.

## How a change reaches AWS

1. A push to `main` runs `.github/workflows/infra.yml`. Its plan job uses the plan role and shows what would change.
2. The apply job names the GitHub environment `production`, so GitHub holds it until the owner clicks **Approve**.
3. Only then does GitHub issue the identity that `insurance-boot-github-apply` accepts. That role assumes `terraform-deployer`
   (at most 1 hour), which applies **exactly the saved plan**, checked by its SHA-256. If AWS changed in between, Terraform refuses it.

**Why planning has its own role:** the plan runs without approval. If it could use `terraform-deployer`, any workflow on `main`
could change AWS without the owner.

**Trust rules** (GitHub's identity provider, audience `sts.amazonaws.com`, exact match, no wildcards):

| Role | Trusts only |
|---|---|
| `insurance-boot-github-plan` | `repo:<OWNER>@<OWNER-ID>/<REPO>@<REPO-ID>:ref:refs/heads/main` |
| `insurance-boot-github-apply`, `insurance-boot-github-release`, `insurance-boot-github-web` | `repo:<OWNER>@<OWNER-ID>/<REPO>@<REPO-ID>:environment:production` |
| `terraform-deployer` | the role `insurance-boot-github-apply`, nothing else |
| `insurance-boot-timer` | EventBridge, for the rule `insurance-app-hourly` only |

This repository uses GitHub's newer identity format with the numeric IDs (checked 2026-12-22); the older format would never match.

**The `production` environment** (the owner sets it in GitHub, T005): required reviewer = the owner; deployment branches = `main` only,
because the identity above does not name the branch; "Allow administrators to bypass" **off**; "Prevent self-review" off, or the
owner could not approve their own push. Free here because the repository is public.

**The repository is public, so its logs and artifacts are too.** The plan file can hold private values: it goes to the state bucket,
never to a GitHub artifact. The log shows only resource names and actions, with the account number masked.

**What this does not stop:** the GitHub login on the Mac belongs to the owner, so a tool using it could click Approve through GitHub's
API or change the environment. Claude never does either (`AGENTS.md`).

## Permissions of `terraform-deployer`

The exact text is `infra/terraform/bootstrap/policies/deployer.json.tftpl`. Allow is a list, so anything not named is refused.
`insurance-app-*` is the main stack's name prefix; `insurance-boot-*` is bootstrap's.

| May | Only |
|---|---|
| network, one server and its disk, fixed address | us-east-2; server types t3.small and t3.medium, so no GPU can ever run |
| buckets, registry, logs, alarms, dashboard, email topic | names starting with `insurance-app-` |
| create roles | named `insurance-app-*` and carrying the boundary below |
| read and write its state and the saved plans | `main/` and `plans/` in the state bucket; bootstrap's `boot/` is out of reach |
| create, change and remove the two $14 actions | on the owner's budget, with the role `insurance-boot-budget-stop`; the budget itself cannot be changed |

**Denied, whatever is allowed later:** EKS, RDS, NAT gateways, other server types, other Regions, reading or writing the keys,
changing the boundary, creating users or access keys, changing the budget.

## The Region lock on everything the stack creates

`insurance-boot-boundary` is the most any `insurance-app-*` role can ever do. It allows only what the running site needs and
carries this lock:

- every service except IAM and STS: **us-east-2 only**;
- `bedrock:InvokeModel*`: **us-east-1, us-east-2 and us-west-2**, because Claude Haiku 5.5 is not offered inside us-east-2
  alone; the `us.` profile is called in us-east-2 and AWS may send the call to another US Region. The `global.` profile is
  refused, so text never leaves the US.

Since 2026-12-23 (T007) it also names AWS's own encryption keys (KMS): the server may unlock its three stored keys, named one by one, only through
Parameter Store, and the web role may unlock the server's disk when it wakes it, only through EC2. AWS does not document whether a
boundary blocks these without being named, and finding out after bootstrap would need a second admin login. It opens no key or file
that was closed before: reading the stored keys still needs the Parameter Store permission above.

The exact text is `infra/terraform/bootstrap/policies/boundary.json.tftpl`.

Source for the three Regions: the Claude Haiku 5.5 page of the Bedrock user guide, "Geo inference details", source Region
us-east-2 (read 2026-12-22), and AWS's own list of the profile's models (checked in T004).

## Permissions of the other roles

Texts: `github-plan.json.tftpl`, `github-release.json.tftpl` and `github-web.json.tftpl` in the same folder.

- **Plan:** reads settings (never the files in `insurance-app-*` buckets) and the main state; its only write is a saved plan under `plans/`.
  It plans without taking the state lock.
- **Release:** pushes images, starts the server named `insurance-app-engine` and runs the deploy on it.
- **Website release:** makes the app `insurance-simplified` once, publishes to its production, sets its settings, points it back to an older
  version, wakes a paused database and keeps its logs 14 days. It may hand over only the role `insurance-app-web`, and only to Amplify. It is
  denied signing in to the database and deleting anything in Amplify. It can apply table changes, because a release does, and it can replace
  the site's settings. AWS's own "create" command is not used: it would make two roles with nearly full power over the account.
- None of them can read a stored key or act outside us-east-2.

## The $14 stop

Bootstrap holds its power: the role `insurance-boot-budget-stop` and the policy `insurance-boot-no-wake`. The two budget actions are in the
main stack, because an action must name the exact web role (T012) and server (T007), which do not exist at bootstrap.
AWS documents no automatic undo in the new month. If waking is still blocked then, the owner approves an `infra.yml` run with `resume` (T043 checks).

## Proof (T005)

The script is `infra/ops/aws-proof.sh` (`deployer`, `plan` or `view`).

- An approved run of `infra.yml` in `proof` mode, as `terraform-deployer`: each of these is refused: create an EKS cluster, an RDS
  database, a NAT gateway; start a GPU server (`--dry-run`); list servers in us-east-1; create a role without the boundary; read a
  stored key's value.
- The plan role is refused when it tries to assume `terraform-deployer` or to create anything.
- On the Mac, `aws-view` is refused when it tries to assume each of the five roles, create anything or read a stored key.
- After the keys are pasted and the state is refreshed, `infra/ops/state-key-check.sh` finds none of them in the bootstrap state.
- Without Approve, the apply job stays waiting and nothing changes.
