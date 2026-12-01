# Vercel project for web/ (Next.js). Stub: reviewed by the owner before any apply.
#
# Notes for the owner (docs/operations.md §4):
# - Plan: Hobby (owner default 2026-11-30). Hobby is for personal or non-commercial use
#   only, keeps runtime logs 1 hour, allows daily crons only (the hourly sweep runs from
#   GitHub Actions), and its terms let Vercel use "Your Content" for AI training unless the
#   owner opts out in the account settings (docs/privacy-notice-draft.md).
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

# Bot protection (P8, PROGRESS.md §4 #13): Vercel's own firewall, no new service, no new
# dependency, no code. The Bot Protection managed ruleset (all plans, Hobby included)
# serves a JavaScript challenge to traffic that is unlikely to be a browser; a page that
# passed it keeps a session in which its own fetch() calls to /api/* go through. Scripts
# would be blocked too, so two bypass rules run first (custom rules before managed rules):
#   1. /api/internal/* - the hourly expiry sweep (GitHub Actions) and the engine worker on
#      the VPS; those routes check their own bearer secrets (CRON_SECRET,
#      ENGINE_SERVICE_TOKEN) and are never public;
#   2. requests carrying x-ops-check = var.ops_check_token - the daily test upload
#      (.github/workflows/daily-upload-check.yml, secret OPS_CHECK_TOKEN). Only when set.
# The app's own rate limits and daily spend cap stay the hard limits behind it.
resource "vercel_firewall_config" "web" {
  count      = var.bot_protection_action == "off" ? 0 : 1
  project_id = vercel_project.web.id
  enabled    = true

  rules {
    rule {
      name        = "ops-bypass-internal"
      description = "Internal job and sweep routes authenticate with their own bearer secrets."
      action = {
        action = "bypass"
      }
      condition_group = [{
        conditions = [{
          type  = "path"
          op    = "pre"
          value = "/api/internal/"
        }]
      }]
    }

    dynamic "rule" {
      for_each = var.ops_check_token == null ? [] : [1]
      content {
        name        = "ops-bypass-daily-check"
        description = "The scheduled daily test upload (GitHub Actions)."
        action = {
          action = "bypass"
        }
        condition_group = [{
          conditions = [{
            type  = "header"
            key   = "x-ops-check"
            op    = "eq"
            value = var.ops_check_token
          }]
        }]
      }
    }
  }

  managed_rulesets {
    bot_protection {
      action = var.bot_protection_action
      active = true
    }
  }
}
