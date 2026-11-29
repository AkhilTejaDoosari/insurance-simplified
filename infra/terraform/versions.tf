# Terraform and provider versions, pinned (P8 skeleton - nothing here has been applied).
#
# No backend block: state stays local until the owner picks a state backend (a state
# file can hold secret values, so it is never committed - see ../.gitignore).
terraform {
  required_version = ">= 1.9.0, < 2.0.0"

  required_providers {
    vercel = {
      source  = "vercel/vercel"
      version = "~> 3.17"
    }
    supabase = {
      source  = "supabase/supabase"
      version = "~> 1.11"
    }
    # The engine host's provider is added here once the owner chooses the host
    # (PROGRESS.md §4 decision 3). See modules/engine-host/main.tf.
  }
}

# Credentials come only from the environment of the person running Terraform
# (VERCEL_API_TOKEN, SUPABASE_ACCESS_TOKEN); never from variables, files or git.
provider "vercel" {
  team = var.vercel_team_id
}

provider "supabase" {}
