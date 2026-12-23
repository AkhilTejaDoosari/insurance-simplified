variable "alert_email" {
  description = "Where alarms go: the address of the owner's budget."
  type        = string
}

variable "instance_id" {
  description = "The server whose hours are counted."
  type        = string
}
