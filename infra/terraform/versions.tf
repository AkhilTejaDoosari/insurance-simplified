# Terraform and provider versions, pinned, and where the state lives (002 T006): under main/ in the
# bootstrap stack's private bucket, never in git (../.gitignore). infra/ops/infra.sh names the
# bucket at `init`, because its name holds the account number.
terraform {
  required_version = ">= 1.10.0, < 2.0.0" # 1.10: state locking in S3 without a second service

  backend "s3" {
    key          = "main/terraform.tfstate"
    region       = "us-east-2"
    use_lockfile = true
  }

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

# us-east-2 only (D-141); the deployer role refuses every other Region. It gets
# its access from GitHub Actions after the owner's approval, never from a profile on a computer (D-145).
provider "aws" {
  region = "us-east-2"

  default_tags {
    tags = {
      Project   = "insurance-simplified"
      ManagedBy = "terraform"
    }
  }
}
