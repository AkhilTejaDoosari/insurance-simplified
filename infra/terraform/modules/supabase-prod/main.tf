# Production Supabase project (Postgres + pgvector + Storage). Stub.
#
# After creation (operator steps, not Terraform; see infra/README.md):
#   1. enable the "vector" extension, apply db/migrations/ in order (db/README.md);
#   2. create the private storage bucket named by SUPABASE_STORAGE_BUCKET;
#   3. put SUPABASE_URL and the server secret key into the web service's environment
#      (never into git, never NEXT_PUBLIC_*).
# Free tier: projects pause after a week without activity; the "keep-alive" in
# PROGRESS.md P8 needs an owner decision (paid plan, or a scheduled health request).
# Session data is deleted after 24 hours (docs/v2/scope.md "Data"): the scheduled
# deletion job is not built yet (docs/operations.md §2).

terraform {
  required_providers {
    supabase = {
      source = "supabase/supabase"
    }
  }
}

resource "supabase_project" "prod" {
  organization_id   = var.organization_id
  name              = var.name
  database_password = var.db_password
  region            = var.region

  lifecycle {
    # the password is set once at creation and rotated outside Terraform
    ignore_changes = [database_password]
    # production data: never destroyed by a plan
    prevent_destroy = true
  }
}
