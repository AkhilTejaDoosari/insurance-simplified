# Engine host (engine/, Docker, FastAPI on port 8000). STUB: the host is an owner
# decision (PROGRESS.md §4 decision 3: Starkwolf VPS or a managed host), so no provider
# and no resource is declared yet. This module only records the inputs and checks them.
#
# What the real module must provide, whichever host is chosen:
#   - run the image by immutable digest (var.image), restart on failure, /health probe;
#   - HTTPS only in front of the engine (the web calls ENGINE_URL over TLS);
#   - inbound traffic only from the web service (Vercel egress) and the operator;
#   - secrets (ENGINE_SERVICE_TOKEN, provider keys, ENGINE_PRICE_*, ENGINE_SPEND_CAP_USD
#     and ENGINE_SPEND_LEDGER on a persistent volume) from the host's secret store,
#     never from Terraform variables committed to git;
#   - the engine worker (engine/app/jobs/worker.py) next to the API when ENGINE_JOBS=1;
#   - logs without document content (docs/operations.md §6).
#
# Example shapes (commented; add the provider to ../../versions.tf when chosen):
#
#   # Starkwolf VPS: usually no Terraform provider -> provision by SSH/cloud-init, or a
#   # generic provider the VPS offers. Keep this module as the single place for it.
#
#   # A managed container host (for example Fly.io, Render, Cloud Run):
#   # resource "<provider>_service" "engine" {
#   #   name  = var.name
#   #   image = var.image
#   #   port  = 8000
#   #   min_instances = 0
#   #   max_instances = 1    # docs/operations.md §4: keep max instances low
#   # }

terraform {
  required_version = ">= 1.9.0"
}

check "engine_host_chosen" {
  assert {
    condition     = contains(["starkwolf-vps", "managed"], var.host)
    error_message = "engine host not chosen yet (owner decision): set engine_host before enabling the engine module."
  }
}

check "engine_image_pinned" {
  assert {
    condition     = var.image != null && can(regex("@sha256:[0-9a-f]{64}$", var.image))
    error_message = "engine image must be pinned by digest (name@sha256:...), built by CI from a commit."
  }
}
