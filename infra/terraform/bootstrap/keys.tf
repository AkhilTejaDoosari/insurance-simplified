# The engine's three keys: Terraform makes the names, the owner pastes the values in the AWS console
# (runbook step 1a). Everything here is about keeping a real value out of Terraform:
#   - value_wo is write-only, so neither the placeholder nor a real key is ever saved in state. A
#     plain `value` with ignore_changes would NOT do: each refresh reads the real key into state.
#   - ignore_changes keeps a later apply from putting the placeholder back.
#   - they are in this stack because Terraform must be allowed to read a parameter to manage it,
#     and no GitHub role may read these.
# The engine must refuse to start on the placeholder (T040).
locals {
  engine_keys = {
    ENGINE_SERVICE_TOKEN       = "Shared secret between the web app and the engine"
    ENGINE_ANTHROPIC_API_KEY   = "Anthropic key of the live site"
    ENGINE_GEMINI_PAID_API_KEY = "Google Gemini (paid) key of the live site"
  }
}

resource "aws_ssm_parameter" "engine_key" {
  for_each = local.engine_keys

  name             = "/insurance-app/${each.key}"
  description      = each.value
  type             = "SecureString"
  tier             = "Standard"
  value_wo         = "PLACEHOLDER"
  value_wo_version = 1

  lifecycle {
    ignore_changes  = [value_wo, value_wo_version]
    prevent_destroy = true
  }
}
