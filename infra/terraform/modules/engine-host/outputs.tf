output "host" {
  description = "The engine host choice."
  value       = var.host
}

output "deploy_command" {
  description = "How the engine is deployed on this host (names only)."
  value       = var.host == "starkwolf-vps" ? "on the VPS: infra/engine-vps/deploy.sh <git-sha> (reads infra/engine-vps/.env)" : "managed host: add its resource to modules/engine-host"
}
