variable "account_id" {
  type = string
}

variable "boundary_arn" {
  description = "The bootstrap policy that limits every role here."
  type        = string
}

variable "github_repository" {
  description = "owner/name; the server clones it without any credential, because it is public."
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
