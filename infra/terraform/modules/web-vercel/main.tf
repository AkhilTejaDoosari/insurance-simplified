# Vercel project for web/ (Next.js). Stub: reviewed by the owner before any apply.
#
# Notes for the owner (docs/operations.md §4):
# - Vercel Hobby is free but for non-commercial use only; Pro is paid. Pick the plan
#   before the first apply (billing is an owner decision, D-020).
# - No secret is written here: `env` values arrive at plan time and are stored by
#   Vercel as encrypted, server-only variables (never NEXT_PUBLIC_*).
# - Preview deployments get the staging values only; production values go to the
#   "production" target alone.

terraform {
  required_providers {
    vercel = {
      source = "vercel/vercel"
    }
  }
}

resource "vercel_project" "web" {
  name           = var.name
  framework      = "nextjs"
  root_directory = "web"

  git_repository = var.github_repository == null ? null : {
    type = "github"
    repo = var.github_repository
    # No auto-deploy to production from a push: releases go through the owner
    # (docs/operations.md §4 "Release path").
    production_branch = "main"
  }
}

# One encrypted variable per server setting. Names only are known in git
# (docs/operations.md §3, plus the OPS_* names in §4); values come from var.env.
resource "vercel_project_environment_variable" "server" {
  for_each = nonsensitive(toset(keys(var.env)))

  project_id = vercel_project.web.id
  key        = each.value
  value      = var.env[each.value]
  target     = var.environment == "production" ? ["production"] : ["preview"]
  sensitive  = true
}
