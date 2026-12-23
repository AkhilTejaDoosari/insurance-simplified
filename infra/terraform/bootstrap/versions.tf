# Bootstrap stack (specs/002-aws-launch T004/T005). The OWNER applies it once, signed in as the
# admin user, then signs out; commands: specs/002-aws-launch/runbook.md step 0. It is never
# applied by GitHub Actions or an agent, and never destroyed.
#
# State: local for the first apply (its bucket does not exist yet), then moved into the state
# bucket under boot/ with an untracked backend_override.tf (runbook step 0). No GitHub role can
# read boot/. The keys are never in this state: see keys.tf.
terraform {
  required_version = ">= 1.11.0, < 2.0.0" # 1.11: write-only values (keys.tf)

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

provider "aws" {
  region = "us-east-2"

  default_tags {
    tags = {
      Project   = "insurance-simplified"
      ManagedBy = "terraform-bootstrap"
    }
  }
}
