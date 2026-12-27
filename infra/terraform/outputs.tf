# Identifiers only; never keys, passwords or connection strings.
output "web_project_id" {
  description = "Vercel project id (null while the web module is off)."
  value       = one(module.web[*].project_id)
}

output "supabase_project_ref" {
  description = "Supabase project ref (null while the Supabase module is off)."
  value       = one(module.supabase[*].project_ref)
}

output "engine_address" {
  description = "The engine's domain name points here (002 T026)."
  value       = module.engine.public_address
}

output "uploads_bucket" {
  description = "S3_BUCKET of the website."
  value       = module.uploads.bucket
}
