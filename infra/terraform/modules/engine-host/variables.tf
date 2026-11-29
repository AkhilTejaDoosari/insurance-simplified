variable "name" {
  description = "Engine service name."
  type        = string
}

variable "host" {
  description = "starkwolf-vps | managed (owner decision)."
  type        = string
}

variable "image" {
  description = "Engine image pinned by digest."
  type        = string
  default     = null
}
