output "bucket" {
  description = "S3_BUCKET in Vercel."
  value       = aws_s3_bucket.uploads.id
}

output "web_role_arn" {
  description = "AWS_ROLE_ARN in Vercel."
  value       = aws_iam_role.web.arn
}
