# Inputs. No secret has a default; secret values are passed at plan time
# (TF_VAR_* environment variables or an untracked *.tfvars file), never committed.

# ------------------------------------------------------------------ safety switches
# Vercel and Supabase are off by default. The AWS part has no switch: it can only be applied from
# GitHub, after the owner has read the plan and clicked Approve.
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

# ------------------------------------------------------------------ AWS (002)
# None is secret. infra.yml passes them from GitHub's repository variables.
variable "site_origin" {
  description = "https origin of the live site, e.g. https://example.vercel.app (GitHub variable APP_BASE_URL)."
  type        = string
  default     = ""

  validation {
    condition     = can(regex("^https://[a-z0-9.-]+$", var.site_origin))
    error_message = "site_origin must be an https origin without a path: set the GitHub variable APP_BASE_URL."
  }
}

variable "vercel_team_slug" {
  description = "The team part of the Vercel address, the same as in the bootstrap stack (GitHub variable VERCEL_TEAM_SLUG)."
  type        = string
  default     = ""

  validation {
    condition     = can(regex("^[a-z0-9-]+$", var.vercel_team_slug))
    error_message = "vercel_team_slug must be lower-case letters, digits and dashes: set the GitHub variable VERCEL_TEAM_SLUG."
  }
}

variable "vercel_project" {
  description = "Name of the Vercel project whose production may use the uploads bucket and wake the server (GitHub variable VERCEL_PROJECT)."
  type        = string
  default     = ""

  validation {
    # No wildcard can pass: the trust rule compares the whole name.
    condition     = can(regex("^[a-z0-9._-]+$", var.vercel_project))
    error_message = "vercel_project must be the project's exact name: set the GitHub variable VERCEL_PROJECT."
  }
}

variable "budget_name" {
  description = "The $20 monthly budget the owner made by hand. Read, never created or changed."
  type        = string
  default     = "My Monthly Cost Budget"
}

variable "alert_email" {
  description = "Where budget and alarm emails go (GitHub secret ALERT_EMAIL). Never in a file of this repository: it is public."
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = can(regex("^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$", var.alert_email))
    error_message = "alert_email must be one email address: set the GitHub secret ALERT_EMAIL."
  }
}
