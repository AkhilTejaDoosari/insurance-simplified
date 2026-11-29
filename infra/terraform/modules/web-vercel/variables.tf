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
