variable "account_id" {
  type = string
}

variable "boundary_arn" {
  description = "The bootstrap policy that limits every role here."
  type        = string
}

variable "site_origin" {
  description = "https origin of the live site; the only page that may upload from a browser."
  type        = string
}

variable "vercel_team_slug" {
  type = string
}

variable "vercel_project" {
  type = string
}

variable "engine_instance_arn" {
  description = "The one server the web app may start."
  type        = string
}

variable "budget" {
  description = "The owner's budget (made by hand) and the $14 stop."
  type = object({
    name          = string
    stop_role_arn = string
    stop_at_usd   = number
    email         = string
  })
}
