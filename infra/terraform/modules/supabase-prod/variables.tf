variable "name" {
  description = "Supabase project name."
  type        = string
}

variable "organization_id" {
  description = "Supabase organization slug."
  type        = string
}

variable "region" {
  description = "Supabase region."
  type        = string
}

variable "db_password" {
  description = "Initial database password (secret; pass at plan time)."
  type        = string
  sensitive   = true
}
