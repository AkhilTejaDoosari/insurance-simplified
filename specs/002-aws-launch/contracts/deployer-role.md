# Contract: who may do what in AWS

Account: the owner's (number kept out of this file; `<ACCOUNT>` below). Region: us-east-2.

| Identity | Made by | Used for | May change things |
|---|---|---|---|
| `aws-view` (IAM user, no access keys) | owner, by hand | every AWS command on the Mac: `--profile aws-view` | **no, and no role trusts it** |
| `insurance-boot-github-plan` (role) | bootstrap stack | `terraform plan` on `main`, before any approval | no: reads settings and state, and saves the plan file under `plans/` in the state bucket |
| `insurance-boot-github-apply` (role) | bootstrap stack | the job that runs after the owner clicks **Approve** | only by assuming `terraform-deployer`; it has no other permission |
| `terraform-deployer` (role) | bootstrap stack | the main stack | only what is listed below |
| `insurance-boot-github-release` (role) | bootstrap stack | the approved engine release: push the image, wake the server, run `deploy.sh` on it | only those three |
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
| `insurance-boot-github-apply`, `insurance-boot-github-release` | `repo:<OWNER>@<OWNER-ID>/<REPO>@<REPO-ID>:environment:production` |
| `terraform-deployer` | the role `insurance-boot-github-apply`, nothing else |

This repository uses GitHub's newer identity format with the numeric IDs (checked 2026-12-22); the older format would never match.

**The `production` environment** (the owner sets it in GitHub, T005): required reviewer = the owner; deployment branches = `main` only,
because the identity above does not name the branch; "Allow administrators to bypass" **off**; "Prevent self-review" off, or the
owner could not approve their own push. Free here because the repository is public.

**The repository is public, so its logs and artifacts are too.** The plan file can hold private values: it goes to the state bucket,
never to a GitHub artifact. The log shows only resource names and actions, with the account number masked.

**What this does not stop:** the GitHub login on the Mac belongs to the owner, so a tool using it could click Approve through GitHub's
API or change the environment. Claude never does either (`AGENTS.md`).

## Permissions of `terraform-deployer`

Allow is a list, so anything not named is refused. The denies repeat the owner's hard limits, so that a later wider allow
cannot open them. `insurance-app-*` is the main stack's name prefix; `insurance-boot-*` is bootstrap's.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "Read", "Effect": "Allow",
      "Action": ["ec2:Describe*", "ecr:Describe*", "ecr:List*", "ecr:GetLifecyclePolicy", "ecr:GetRepositoryPolicy",
        "logs:Describe*", "logs:List*", "cloudwatch:Describe*", "cloudwatch:Get*", "cloudwatch:List*", "sns:Get*", "sns:List*",
        "ssm:DescribeParameters", "iam:Get*", "iam:List*", "budgets:ViewBudget"],
      "Resource": "*" },
    { "Sid": "Network", "Effect": "Allow",
      "Action": ["ec2:CreateVpc", "ec2:DeleteVpc", "ec2:ModifyVpcAttribute", "ec2:CreateSubnet", "ec2:DeleteSubnet",
        "ec2:ModifySubnetAttribute", "ec2:CreateInternetGateway", "ec2:DeleteInternetGateway", "ec2:AttachInternetGateway",
        "ec2:DetachInternetGateway", "ec2:CreateRouteTable", "ec2:DeleteRouteTable", "ec2:CreateRoute", "ec2:DeleteRoute",
        "ec2:AssociateRouteTable", "ec2:DisassociateRouteTable", "ec2:CreateSecurityGroup", "ec2:DeleteSecurityGroup",
        "ec2:AuthorizeSecurityGroup*", "ec2:RevokeSecurityGroup*", "ec2:AllocateAddress", "ec2:ReleaseAddress",
        "ec2:AssociateAddress", "ec2:DisassociateAddress", "ec2:CreateTags", "ec2:DeleteTags"],
      "Resource": "*" },
    { "Sid": "Server", "Effect": "Allow",
      "Action": ["ec2:RunInstances", "ec2:StartInstances", "ec2:StopInstances", "ec2:TerminateInstances",
        "ec2:ModifyInstanceAttribute", "ec2:ModifyInstanceMetadataOptions", "ec2:ModifyInstanceCreditSpecification",
        "ec2:AssociateIamInstanceProfile", "ec2:DisassociateIamInstanceProfile", "ec2:ModifyVolume"],
      "Resource": "*" },
    { "Sid": "ImageName", "Effect": "Allow", "Action": "ssm:GetParameter*",
      "Resource": "arn:aws:ssm:us-east-2::parameter/aws/service/ami-amazon-linux-latest/*" },
    { "Sid": "Buckets", "Effect": "Allow", "Action": "s3:*",
      "Resource": ["arn:aws:s3:::insurance-app-*", "arn:aws:s3:::insurance-app-*/*"] },
    { "Sid": "State", "Effect": "Allow", "Action": ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::insurance-boot-state-*", "arn:aws:s3:::insurance-boot-state-*/main/*",
        "arn:aws:s3:::insurance-boot-state-*/plans/*"] },
    { "Sid": "NamedServices", "Effect": "Allow",
      "Action": ["ecr:*", "logs:*", "sns:*", "ssm:PutParameter", "ssm:DeleteParameter",
        "ssm:AddTagsToResource", "ssm:RemoveTagsFromResource", "ssm:ListTagsForResource",
        "cloudwatch:PutMetricAlarm", "cloudwatch:DeleteAlarms", "cloudwatch:TagResource", "cloudwatch:PutDashboard",
        "cloudwatch:DeleteDashboards"],
      "Resource": ["arn:aws:ecr:us-east-2:<ACCOUNT>:repository/insurance-app-*",
        "arn:aws:logs:us-east-2:<ACCOUNT>:log-group:/insurance-app/*", "arn:aws:sns:us-east-2:<ACCOUNT>:insurance-app-*",
        "arn:aws:ssm:us-east-2:<ACCOUNT>:parameter/insurance-app/*",
        "arn:aws:cloudwatch:us-east-2:<ACCOUNT>:alarm:insurance-app-*",
        "arn:aws:cloudwatch::<ACCOUNT>:dashboard/insurance-app-*"] },
    { "Sid": "RolesOnlyInsideTheBoundary", "Effect": "Allow",
      "Action": ["iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy", "iam:DeleteRolePolicy"],
      "Resource": "arn:aws:iam::<ACCOUNT>:role/insurance-app-*",
      "Condition": { "StringEquals": { "iam:PermissionsBoundary": "arn:aws:iam::<ACCOUNT>:policy/insurance-boot-boundary" } } },
    { "Sid": "RoleUpkeep", "Effect": "Allow",
      "Action": ["iam:DeleteRole", "iam:TagRole", "iam:UntagRole", "iam:UpdateAssumeRolePolicy", "iam:CreateInstanceProfile",
        "iam:DeleteInstanceProfile", "iam:TagInstanceProfile", "iam:AddRoleToInstanceProfile", "iam:RemoveRoleFromInstanceProfile"],
      "Resource": ["arn:aws:iam::<ACCOUNT>:role/insurance-app-*", "arn:aws:iam::<ACCOUNT>:instance-profile/insurance-app-*"] },
    { "Sid": "GiveRoleToServerOnly", "Effect": "Allow", "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::<ACCOUNT>:role/insurance-app-*",
      "Condition": { "StringEquals": { "iam:PassedToService": "ec2.amazonaws.com" } } },
    { "Sid": "DenyNeverList", "Effect": "Deny",
      "Action": ["eks:*", "rds:*", "ec2:CreateNatGateway"], "Resource": "*" },
    { "Sid": "DenyReadingKeys", "Effect": "Deny", "Action": "ssm:GetParameter*",
      "Resource": "arn:aws:ssm:us-east-2:<ACCOUNT>:parameter/insurance-app/*" },
    { "Sid": "DenyOtherServerTypes", "Effect": "Deny", "Action": "ec2:RunInstances",
      "Resource": "arn:aws:ec2:*:*:instance/*",
      "Condition": { "StringNotEquals": { "ec2:InstanceType": ["t3.small", "t3.medium"] } } },
    { "Sid": "DenyResizeToOtherTypes", "Effect": "Deny", "Action": "ec2:ModifyInstanceAttribute", "Resource": "*",
      "Condition": { "Null": { "ec2:Attribute/InstanceType": "false" },
        "StringNotEquals": { "ec2:Attribute/InstanceType": ["t3.small", "t3.medium"] } } },
    { "Sid": "DenyOtherRegions", "Effect": "Deny", "NotAction": ["iam:*", "sts:*", "budgets:*"], "Resource": "*",
      "Condition": { "StringNotEquals": { "aws:RequestedRegion": "us-east-2" } } },
    { "Sid": "DenyTouchingTheLock", "Effect": "Deny",
      "Action": ["iam:DeleteRolePermissionsBoundary", "iam:PutRolePermissionsBoundary", "iam:CreatePolicyVersion",
        "iam:SetDefaultPolicyVersion", "iam:DeletePolicy*", "iam:CreateUser", "iam:CreateAccessKey", "budgets:ModifyBudget"],
      "Resource": "*" }
  ]
}
```

GPUs are refused by the two server-type rules: only t3.small and t3.medium can ever run, and neither has a GPU.

## The Region lock on everything the stack creates

`insurance-boot-boundary` is the most any `insurance-app-*` role can ever do. It allows only what the running site needs and
carries this lock:

- every service except IAM and STS: **us-east-2 only**;
- `bedrock:InvokeModel*`: **us-east-1, us-east-2 and us-west-2**, because Claude Haiku 5.5 is not offered inside us-east-2
  alone; the `us.` profile is called in us-east-2 and AWS may send the call to another US Region. The `global.` profile is
  refused, so text never leaves the US.

```json
[
  { "Sid": "RegionLock", "Effect": "Deny", "NotAction": ["iam:*", "sts:*", "bedrock:InvokeModel*"], "Resource": "*",
    "Condition": { "StringNotEquals": { "aws:RequestedRegion": "us-east-2" } } },
  { "Sid": "BedrockUsOnly", "Effect": "Deny", "Action": "bedrock:InvokeModel*", "Resource": "*",
    "Condition": { "StringNotEquals": { "aws:RequestedRegion": ["us-east-1", "us-east-2", "us-west-2"] } } }
]
```

Source for the three Regions: the Claude Haiku 5.5 page of the Bedrock user guide, "Geo inference details", source Region
us-east-2 (read 2026-12-22). T004 checks it again, because AWS can change the list.

## Permissions of the plan role

The `Read` and `ImageName` statements above; the settings (not the files) of `insurance-app-*` buckets; read on `main/*` and write on
`plans/*` in the state bucket; the same denies. It plans without taking the state lock, so it needs no other write. T004 settles the exact list.

## Proof (T005)

- An approved run of `infra.yml` in `proof` mode, as `terraform-deployer`: each of these is refused: create an EKS cluster, an RDS
  database, a NAT gateway; start a GPU server (`--dry-run`); list servers in us-east-1; create a role without the boundary; read a
  stored key's value (writing one is allowed).
- The plan role is refused when it tries to assume `terraform-deployer` or to create anything.
- On the Mac, `aws-view` is refused when it tries to assume each of the four roles, create anything or read a stored key.
- Without Approve, the apply job stays waiting and nothing changes.
