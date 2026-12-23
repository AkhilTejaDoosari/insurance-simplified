# Terraform and provider versions, pinned (P8 skeleton - nothing here has been applied).
#
# No backend block yet: the state bucket comes with 002 T006 (a state file can hold secret
# values, so it is never committed - see ../.gitignore).
terraform {
  required_version = ">= 1.10.0, < 2.0.0" # 1.10: state locking in S3 without a second service

  required_providers {
    vercel = {
      source  = "vercel/vercel"
      version = "~> 3.17"
    }
    supabase = {
      source  = "supabase/supabase"
      version = "~> 1.11"
    }
    # The engine server and the uploads bucket (specs/002-aws-launch).
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

# Credentials come only from the environment of the person running Terraform
# (VERCEL_API_TOKEN, SUPABASE_ACCESS_TOKEN); never from variables, files or git.
provider "vercel" {
  team = var.vercel_team_id
}

provider "supabase" {}

# us-east-2 only (D-141); the deployer role refuses every other Region. No profile is written
# here: run Terraform with AWS_PROFILE=deploy, never as admin (AGENTS.md "AWS"). Without one it
# stops, because this Mac has no default AWS credentials.
provider "aws" {
  region = "us-east-2"

  default_tags {
    tags = {
      Project   = "insurance-simplified"
      ManagedBy = "terraform"
    }
  }
}
