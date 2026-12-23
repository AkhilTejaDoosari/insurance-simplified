data "aws_caller_identity" "current" {}

# FR-001: the owner's $20 budget must exist before anything else. Read only: Terraform never
# creates, changes or imports it, nor the $5 anomaly alert.
# "Monthly" is checked in runbook step 0 before the plan, not here: the provider (6.75.0, and its
# main branch on 2026-12-23) declares time_unit for this lookup but never fills it in.
data "aws_budgets_budget" "monthly" {
  name = var.budget_name

  lifecycle {
    postcondition {
      condition = (
        length(self.budget_limit) == 1 &&
        alltrue([for l in self.budget_limit : tonumber(l.amount) == 20 && l.unit == "USD"])
      )
      error_message = "The owner's budget must have one limit, 20 USD. Nothing is created without it."
    }
  }
}

locals {
  account_id = data.aws_caller_identity.current.account_id

  policy_values = {
    account     = local.account_id
    budget_name = var.budget_name
  }
}

# --- State bucket: main/ (main stack), plans/ (saved plans, 7 days), boot/ (this stack) ---

resource "aws_s3_bucket" "state" {
  bucket = "insurance-boot-state-${local.account_id}"

  depends_on = [data.aws_budgets_budget.monthly]

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket = aws_s3_bucket.state.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket     = aws_s3_bucket.state.id
  depends_on = [aws_s3_bucket_versioning.state]

  rule {
    id     = "saved-plans"
    status = "Enabled"

    filter {
      prefix = "plans/"
    }

    expiration {
      days = 7
    }
  }

  rule {
    id     = "old-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

# --- The most any role of the main stack can ever do, with the Region lock ---

resource "aws_iam_policy" "boundary" {
  name        = "insurance-boot-boundary"
  description = "Upper limit for every insurance-app-* role; us-east-2 only, Bedrock in three US Regions"
  policy      = templatefile("${path.module}/policies/boundary.json.tftpl", local.policy_values)
}
