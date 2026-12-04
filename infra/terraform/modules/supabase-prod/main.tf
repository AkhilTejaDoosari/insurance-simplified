# Production Supabase project (Postgres + pgvector + Storage). Stub.
#
# After creation (operator steps, not Terraform; see infra/README.md):
#   1. enable the "vector" extension, apply db/migrations/ in order (db/README.md);
#   2. create the private storage bucket named by SUPABASE_STORAGE_BUCKET, file size limit
#      20 MiB, allowed MIME types application/pdf only (D-076; this provider manages no
#      bucket: infra/README.md "Owner runs these" §1);
#   3. put SUPABASE_URL and the server secret key into the web service's environment
#      (never into git, never NEXT_PUBLIC_*).
# Plan: FREE tier (owner default 2026-11-30): no instance_size is set (the free tier's
# shared instance). Free projects pause after a week without activity:
# .github/workflows/supabase-keepalive.yml reads once a day (secret SUPABASE_OPS_KEY,
# variable SUPABASE_URL). The free tier has no automatic backups and no point-in-time
# recovery (supabase.com/pricing), and a deleted Storage object is gone unless bucket
# versioning is on. Session data is deleted after 24 hours by the hourly sweep
# (.github/workflows/expire-sessions.yml, docs/operations.md §2).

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
  # no instance_size: the free tier (a paid size is a billing decision, D-020)

  lifecycle {
    # the password is set once at creation and rotated outside Terraform
    ignore_changes = [database_password]
    # production data: never destroyed by a plan
    prevent_destroy = true
  }
}
