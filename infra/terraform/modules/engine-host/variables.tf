variable "name" {
  description = "Engine service name."
  type        = string
}

variable "host" {
  description = "starkwolf-vps (owner default 2026-11-30: Docker on the owner's VPS, not managed by Terraform) | managed."
  type        = string
}

variable "image" {
  description = "Managed host only: engine image pinned by digest. The VPS builds from a git sha (infra/engine-vps/deploy.sh)."
  type        = string
  default     = null
}
