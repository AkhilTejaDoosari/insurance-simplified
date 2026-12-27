# AWS changes come only from GitHub Actions, after the owner clicks Approve (D-145).
# GitHub proves who it is with a short-lived identity token; no AWS key is stored anywhere.

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

locals {
  # A job that names an environment gets the environment in its identity, not the branch. The
  # branch rule (main only) and the owner's approval live in the GitHub environment itself.
  github_subjects = {
    plan    = "${var.github_subject_prefix}:ref:refs/heads/main"
    apply   = "${var.github_subject_prefix}:environment:production"
    release = "${var.github_subject_prefix}:environment:production"
    web     = "${var.github_subject_prefix}:environment:production"
  }

  github_policies = {
    plan    = templatefile("${path.module}/policies/github-plan.json.tftpl", local.policy_values)
    apply   = jsonencode({ Version = "2012-10-17", Statement = [{ Sid = "BecomeDeployer", Effect = "Allow", Action = "sts:AssumeRole", Resource = aws_iam_role.deployer.arn }] })
    release = templatefile("${path.module}/policies/github-release.json.tftpl", local.policy_values)
    web     = templatefile("${path.module}/policies/github-web.json.tftpl", local.policy_values)
  }
}

resource "aws_iam_role" "github" {
  for_each = local.github_subjects

  name                 = "insurance-boot-github-${each.key}"
  max_session_duration = 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = each.value
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "github" {
  for_each = local.github_subjects

  name   = "permissions"
  role   = aws_iam_role.github[each.key].id
  policy = local.github_policies[each.key]
}

# --- terraform-deployer: the only role that builds the main stack ---

resource "aws_iam_role" "deployer" {
  name                 = "terraform-deployer"
  max_session_duration = 3600

  # Only the approved GitHub role. Never aws-view, never the plan role.
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = aws_iam_role.github["apply"].arn }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "deployer" {
  name   = "permissions"
  role   = aws_iam_role.deployer.id
  policy = templatefile("${path.module}/policies/deployer.json.tftpl", local.policy_values)
}
