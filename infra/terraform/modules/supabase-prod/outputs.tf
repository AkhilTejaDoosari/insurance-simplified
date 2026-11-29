output "project_ref" {
  description = "Supabase project ref (an identifier, not a key)."
  value       = supabase_project.prod.id
}
