# V2 hosting (docs/v2/scope.md "Architecture"; docs/operations.md §4):
#
#   browser -> Vercel Hobby (web/, Next.js) <- engine worker on the owner's VPS (pulls jobs)
#                         \-> Supabase free tier (Postgres + Storage)
# Owner defaults 2026-11-30. The VPS is not managed here (modules/engine-host is a
# documented null module; infra/engine-vps/deploy.sh deploys it).
#
# SKELETON ONLY. Not applied, no state, no accounts. Creating these files is not
# permission to deploy (docs/operations.md §4 "Approval boundary").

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

module "engine" {
  source = "./modules/engine-host"
  count  = var.enable_engine ? 1 : 0

  name  = local.name
  host  = var.engine_host
  image = var.engine_image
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
