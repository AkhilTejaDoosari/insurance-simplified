output "state_bucket" {
  description = "For backend_override.tf (runbook step 0)."
  value       = aws_s3_bucket.state.id
}

output "key_parameters" {
  description = "Names only: paste the values in the console (runbook step 1a)."
  value       = sort([for p in aws_ssm_parameter.engine_key : p.name])
}
