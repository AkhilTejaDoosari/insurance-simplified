# Engine host = the owner's VPS ("Starkwolf"), owner default 2026-11-30. A DOCUMENTED NULL
# MODULE: the VPS is not managed by Terraform (no provider, no resource, no credential).
# The engine runs there as Docker containers from infra/engine-vps/docker-compose.yml and
# is deployed by the owner with infra/engine-vps/deploy.sh <git-sha> (build from that
# commit, docker compose up -d, wait for /health, roll back on failure).
#
# What the VPS setup provides (infra/engine-vps, docs/operations.md §4 "V2 hosting"):
#   - engine API + background worker from one image, restart unless-stopped, /health probe;
#   - no published engine port: the worker pulls jobs from the web app over HTTPS
#     (ENGINE_JOBS=1 on the web); an opt-in Caddy profile ("tls") fronts the API with
#     automatic HTTPS only for the synchronous read path;
#   - read-only root filesystem, no capabilities, memory/CPU limits, /tmp as tmpfs;
#   - spend ledgers on a persistent volume (production state never in /tmp);
#   - secrets in an untracked .env (chmod 600) on the VPS, never in Terraform or git;
#   - never the free test providers' keys (GEMINI_API_KEY, GROQ_API_KEY, D-045).
#
# This module only records the choice and checks the inputs, so a later move to a managed
# container host (Fly.io, Render, Cloud Run, ...) has one place to add its resource.

terraform {
  required_version = ">= 1.10.0"
}

check "engine_host_known" {
  assert {
    condition     = contains(["starkwolf-vps", "managed"], var.host)
    error_message = "engine_host must be starkwolf-vps (default) or managed."
  }
}

check "managed_image_pinned" {
  assert {
    # The VPS builds its image from a git sha (deploy.sh); a managed host pulls a registry
    # image, which must then be pinned by digest.
    condition     = var.host != "managed" || (var.image != null && can(regex("@sha256:[0-9a-f]{64}$", coalesce(var.image, "-"))))
    error_message = "a managed engine host needs an image pinned by digest (name@sha256:...)."
  }
}
