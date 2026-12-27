# Visitors' PDFs and the sample (002 T012), and the web app's short-lived access to them.
# Private, encrypted, never public, no old versions: a deleted file is gone.

terraform {
  required_providers {
    aws = {
      source = "hashicorp/aws"
    }
  }
}

resource "aws_s3_bucket" "uploads" {
  bucket        = "insurance-app-uploads-${var.account_id}"
  force_destroy = true # contents live 24 hours at most, or can be seeded again (research.md §9)
}

resource "aws_s3_bucket_public_access_block" "uploads" {
  bucket = aws_s3_bucket.uploads.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Only the second safety net (FR-011): S3 can run it up to a day late. The hourly sweep is the promise.
resource "aws_s3_bucket_lifecycle_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id

  rule {
    id     = "visitor-files"
    status = "Enabled"

    filter {
      prefix = "sessions/"
    }

    expiration {
      days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# The browser sends large files straight here, with an address signed for one file (FR-013).
resource "aws_s3_bucket_cors_configuration" "uploads" {
  bucket = aws_s3_bucket.uploads.id

  cors_rule {
    allowed_origins = [var.site_origin]
    allowed_methods = ["PUT"]
    allowed_headers = ["content-type", "if-none-match"]
    max_age_seconds = 600
  }
}

# --- the website on AWS Amplify: short-lived access, no stored key (FR-012, D-148) ---

resource "aws_iam_role" "web" {
  name                  = "insurance-app-web"
  permissions_boundary  = var.boundary_arn
  force_detach_policies = true # the $14 stop may have attached insurance-boot-no-wake

  # The trust AWS documents for a role of one's own in Amplify: this account's app of this name only.
  # Who may hand the role to it is limited on the other side (iam:PassRole, contracts/deployer-role.md).
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "amplifygen3.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = var.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:amplifygen3:us-east-2:${var.account_id}:app/insurance-simplified/environment/*" }
      }
    }]
  })
}

resource "aws_iam_role_policy" "web" {
  name = "permissions"
  role = aws_iam_role.web.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "ListUploads", Effect = "Allow", Action = "s3:ListBucket", Resource = aws_s3_bucket.uploads.arn },
      {
        Sid      = "Files"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.uploads.arn}/*"
      },
      # Its database (D-149): every request is signed with this role.
      {
        Sid       = "ReachItsDatabase"
        Effect    = "Allow"
        Action    = "amplifygen3:Connect"
        Resource  = "arn:aws:amplifygen3:us-east-2:${var.account_id}:app/insurance-simplified/environment/production/branch/*"
        Condition = { StringEquals = { "aws:ResourceAccount" = var.account_id } }
      },
      # What the site prints. AWS doesn't say whether a role of one's own needs this, so it is spelled out.
      {
        Sid    = "WriteItsLogs"
        Effect = "Allow"
        Action = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:DescribeLogStreams", "logs:PutLogEvents"]
        Resource = [
          "arn:aws:logs:us-east-2:${var.account_id}:log-group:/aws/amplifygen3/insurance-simplified/*",
          "arn:aws:logs:us-east-2:${var.account_id}:log-group:/aws/amplifygen3/insurance-simplified/*:*",
        ]
      },
      # It can start this one server and see its state; it cannot stop or change it.
      { Sid = "WakeEngine", Effect = "Allow", Action = "ec2:StartInstances", Resource = var.engine_instance_arn },
      { Sid = "SeeEngine", Effect = "Allow", Action = "ec2:DescribeInstances", Resource = "*" },
      # Starting a server unlocks its encrypted disk. AWS does not document whether its own disk key
      # needs this under a boundary, so it is spelled out: only through EC2, only for the server.
      {
        Sid       = "UnlockItsDisk"
        Effect    = "Allow"
        Action    = ["kms:Decrypt", "kms:DescribeKey"] # making new disk keys is for new disks; a wake makes none
        Resource  = "arn:aws:kms:us-east-2:${var.account_id}:key/*"
        Condition = { StringEquals = { "kms:ViaService" = "ec2.us-east-2.amazonaws.com" } }
      },
      {
        Sid      = "LendTheDiskKeyToTheServer"
        Effect   = "Allow"
        Action   = "kms:CreateGrant"
        Resource = "arn:aws:kms:us-east-2:${var.account_id}:key/*"
        Condition = {
          StringEquals = { "kms:ViaService" = "ec2.us-east-2.amazonaws.com" }
          Bool         = { "kms:GrantIsForAWSResource" = "true" }
        }
      },
    ]
  })
}

# --- $14: no more wakes (the other half, stopping the server, is in engine-aws) ---

resource "aws_budgets_budget_action" "no_wake" {
  budget_name        = var.budget.name
  action_type        = "APPLY_IAM_POLICY"
  approval_model     = "AUTOMATIC"
  notification_type  = "ACTUAL"
  execution_role_arn = var.budget.stop_role_arn

  action_threshold {
    action_threshold_type  = "ABSOLUTE_VALUE"
    action_threshold_value = var.budget.stop_at_usd
  }

  definition {
    iam_action_definition {
      policy_arn = "arn:aws:iam::${var.account_id}:policy/insurance-boot-no-wake"
      roles      = [aws_iam_role.web.name]
    }
  }

  subscriber {
    address           = var.budget.email
    subscription_type = "EMAIL"
  }
}
