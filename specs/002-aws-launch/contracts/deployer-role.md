# Contract: who may do what in AWS

Account: the owner's (number kept out of this file; `<ACCOUNT>` below). Region: us-east-2.

| Identity | Made by | Used for | May change things |
|---|---|---|---|
| `aws-view` (IAM user, no access keys) | owner, by hand | the default for every command: `--profile aws-view` | no |
| `terraform-deployer` (role) | bootstrap stack | the main stack only: `--profile deploy` | only what is listed below |
| `akhil-admin` (IAM user, MFA) | owner, by hand | the bootstrap apply, once, after the owner's yes; later bootstrap changes the same way | yes; never stored as a profile here |

## How `deploy` is opened

- The role trusts only `aws-view` **and only with a fresh MFA code**, for sessions of at most 1 hour. Looking stays free;
  changing needs the owner to type a code. So `aws-view` needs its own MFA device.
- **To confirm (T004)**: `aws login` credentials plus an MFA code can assume the role, and how the code reaches Terraform,
  which does not ask for one itself. If this cannot work, stop and ask the owner; do not drop the MFA rule silently.

## Permissions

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
      "Resource": ["arn:aws:s3:::insurance-boot-state-*", "arn:aws:s3:::insurance-boot-state-*/main/*"] },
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

## Proof (T005)

With `--profile deploy`, each of these is refused: create an EKS cluster, an RDS database, a NAT gateway; start a GPU server
(`--dry-run`); list servers in us-east-1; create a role without the boundary; read a stored key's value (writing one is allowed).
`aws-view` cannot read one either.
