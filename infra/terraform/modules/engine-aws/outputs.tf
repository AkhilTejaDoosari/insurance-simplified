output "instance_id" {
  value = aws_instance.engine.id
}

output "instance_arn" {
  value = aws_instance.engine.arn
}

output "public_address" {
  description = "The domain name points here."
  value       = aws_eip.engine.public_ip
}

output "repository_url" {
  value = aws_ecr_repository.engine.repository_url
}
