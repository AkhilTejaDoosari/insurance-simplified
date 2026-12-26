# Hosting (specs/002-aws-launch/plan.md; docs/operations.md §4):
#
#   browser -> Vercel Hobby (web/, Next.js) -> engine and worker on one sleeping EC2 server
#                         |-> S3 (PDFs)         (this stack, us-east-2)
#                         \-> Supabase free tier (Postgres)
#
# The AWS part is planned and applied only by .github/workflows/infra.yml, after the owner's Approve
# (D-145). The Vercel and Supabase parts stay switched off there; both exist already, made by hand.

locals {
  name = "${var.project_name}-${var.environment}"
}

module "supabase" {
  source = "./modules/supabase-prod"
  count  = var.enable_supabase ? 1 : 0

  name            = local.name
  organization_id = var.supabase_organization_id
  region          = var.supabase_region
  db_password     = var.supabase_db_password
}

# --- AWS ---

data "aws_caller_identity" "current" {}

# The owner's budget, made by hand and only read (FR-001): without it, no plan is made. The alert
# address can't be read from it: provider 6.75.0 declares `notification` for this lookup but never
# fills it in. It comes from the GitHub secret ALERT_EMAIL (var.alert_email).
data "aws_budgets_budget" "monthly" {
  name = var.budget_name
}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  boundary_arn = "arn:aws:iam::${local.account_id}:policy/insurance-boot-boundary"

  # AWS may use $15 of the owner's $20; billing data is some hours late, so stop at $14 (FR-025).
  budget = {
    name          = data.aws_budgets_budget.monthly.name
    stop_role_arn = "arn:aws:iam::${local.account_id}:role/insurance-boot-budget-stop"
    stop_at_usd   = 14
    email         = var.alert_email
  }
}

module "engine" {
  source = "./modules/engine-aws"

  account_id        = local.account_id
  boundary_arn      = local.boundary_arn
  github_repository = var.github_repository
  budget            = local.budget
}

module "uploads" {
  source = "./modules/uploads-s3"

  account_id          = local.account_id
  boundary_arn        = local.boundary_arn
  site_origin         = var.site_origin
  vercel_team_slug    = var.vercel_team_slug
  vercel_project      = var.vercel_project
  engine_instance_arn = module.engine.instance_arn
  budget              = local.budget
}

module "monitoring" {
  source = "./modules/monitoring"

  alert_email = var.alert_email
  instance_id = module.engine.instance_id
}

module "web" {
  source = "./modules/web-vercel"
  count  = var.enable_web ? 1 : 0

  name              = local.name
  github_repository = var.github_repository
  environment       = var.environment
  env               = var.web_env

  bot_protection_action = var.bot_protection_action
  ops_check_token       = var.ops_check_token
}
