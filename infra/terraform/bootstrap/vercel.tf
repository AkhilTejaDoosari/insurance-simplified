# Vercel's identity for the web app's short-lived AWS access. Only the provider is here; the web
# app's role is in the main stack and trusts one project's production (T012, T013).
resource "aws_iam_openid_connect_provider" "vercel" {
  url            = "https://oidc.vercel.com/${var.vercel_team_slug}"
  client_id_list = ["https://vercel.com/${var.vercel_team_slug}"]
}
