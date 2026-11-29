# V2 hosting (docs/v2/scope.md "Architecture"; docs/operations.md §4):
#
#   browser -> Vercel (web/, Next.js) -> engine host (engine/, Docker, FastAPI)
#                         \-> Supabase (Postgres + pgvector + Storage), production project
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
}
