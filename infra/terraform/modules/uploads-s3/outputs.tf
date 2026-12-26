output "bucket" {
  description = "S3_BUCKET of the website."
  value       = aws_s3_bucket.uploads.id
}

output "web_role_arn" {
  description = "The role the website runs with."
  value       = aws_iam_role.web.arn
}
