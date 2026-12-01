# Inputs. No secret has a default; secret values are passed at plan time
# (TF_VAR_* environment variables or an untracked *.tfvars file), never committed.

# ------------------------------------------------------------------ safety switches
# Every module is off by default: an accidental `terraform apply` with credentials
# creates nothing until the owner turns a part on deliberately.
variable "enable_web" {
  description = "Create the Vercel project for web/ (owner approval required)."
  type        = bool
  default     = false
}

variable "enable_supabase" {
  description = "Create the production Supabase project (owner approval required)."
  type        = bool
  default     = false
}

variable "enable_engine" {
  description = "Record the engine host choice (starkwolf-vps creates nothing; the VPS is deployed by infra/engine-vps/deploy.sh)."
  type        = bool
  default     = false
}

# ------------------------------------------------------------------ naming
variable "project_name" {
  description = "Base name for every resource."
  type        = string
  default     = "insurance-simplified"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,40}$", var.project_name))
    error_message = "project_name: lowercase letters, digits and hyphens, 3-41 characters."
  }
}

variable "environment" {
  description = "staging or production."
  type        = string
  default     = "staging"

  validation {
    condition     = contains(["staging", "production"], var.environment)
    error_message = "environment must be staging or production."
  }
}

# ------------------------------------------------------------------ Vercel (web/)
variable "vercel_team_id" {
  description = "Vercel team (scope) id; null = the token's personal account."
  type        = string
  default     = null
}

variable "github_repository" {
  description = "owner/name of the GitHub repository Vercel builds from."
  type        = string
  default     = null
}

variable "web_env" {
  description = "Server environment for web/ by NAME => value (names in docs/operations.md §3). Values are secrets: pass them at plan time, never commit them."
  type        = map(string)
  default     = {}
  sensitive   = true
}

variable "bot_protection_action" {
  description = "Vercel Bot Protection managed ruleset on the web project: challenge (default) | log | off."
  type        = string
  default     = "challenge"
}

variable "ops_check_token" {
  description = "Secret value of the x-ops-check header the daily test upload sends to bypass bot protection (same value as the GitHub secret OPS_CHECK_TOKEN); null = no bypass rule."
  type        = string
  default     = null
  sensitive   = true
}

# ------------------------------------------------------------------ Supabase
variable "supabase_organization_id" {
  description = "Supabase organization slug that will own the production project."
  type        = string
  default     = null
}

variable "supabase_region" {
  description = "Supabase region (keep it near the engine host and Vercel functions)."
  type        = string
  default     = "us-east-1"
}

variable "supabase_db_password" {
  description = "Initial database password for the production project (secret)."
  type        = string
  default     = null
  sensitive   = true
}

# ------------------------------------------------------------------ engine host
variable "engine_host" {
  description = "Engine host: starkwolf-vps (owner default 2026-11-30; Docker on the VPS, deployed by infra/engine-vps/deploy.sh, no Terraform resource) | managed."
  type        = string
  default     = "starkwolf-vps"
}

variable "engine_image" {
  description = "Engine container image reference with an immutable digest (built by CI from a commit)."
  type        = string
  default     = null
}
