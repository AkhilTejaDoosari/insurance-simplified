variable "name" {
  description = "Vercel project name."
  type        = string
}

variable "github_repository" {
  description = "owner/name of the GitHub repository; null = no Git link (manual deploys only)."
  type        = string
  default     = null
}

variable "environment" {
  description = "staging (preview target) or production (production target)."
  type        = string
}

variable "env" {
  description = "Server environment variables, NAME => value (secret values)."
  type        = map(string)
  default     = {}
  sensitive   = true

  validation {
    # Server secrets must never be exposed to the browser bundle (SEC-10).
    condition     = alltrue([for k in keys(var.env) : !startswith(k, "NEXT_PUBLIC_")])
    error_message = "web env: NEXT_PUBLIC_* variables are not allowed here (server secrets only)."
  }
}

variable "bot_protection_action" {
  description = "Vercel Bot Protection managed ruleset: challenge | log | off (off = no firewall config)."
  type        = string
  default     = "challenge"

  validation {
    condition     = contains(["challenge", "log", "off"], var.bot_protection_action)
    error_message = "bot_protection_action must be challenge, log or off."
  }
}

variable "ops_check_token" {
  description = "Secret header value that lets the daily test upload bypass bot protection (null = no bypass rule)."
  type        = string
  default     = null
  sensitive   = true

  validation {
    condition     = var.ops_check_token == null || length(coalesce(var.ops_check_token, "")) >= 32
    error_message = "ops_check_token must be at least 32 characters (e.g. openssl rand -hex 32)."
  }
}
