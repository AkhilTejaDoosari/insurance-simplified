# Identifiers only; never keys, passwords or connection strings.
output "web_project_id" {
  description = "Vercel project id (null while the web module is off)."
  value       = one(module.web[*].project_id)
}

output "supabase_project_ref" {
  description = "Supabase project ref (null while the Supabase module is off)."
  value       = one(module.supabase[*].project_ref)
}

output "engine_host" {
  description = "The engine host choice this configuration was planned with."
  value       = one(module.engine[*].host)
}

output "engine_deploy_command" {
  description = "How the engine is deployed (names only)."
  value       = one(module.engine[*].deploy_command)
}
