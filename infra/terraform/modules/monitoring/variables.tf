variable "alert_email" {
  description = "Where alarms go."
  type        = string
  sensitive   = true
}

variable "instance_id" {
  description = "The server whose hours are counted."
  type        = string
}
