variable "github_subject_prefix" {
  description = "This repository in GitHub's identity token, with the numeric IDs: gh api repos/{owner}/{repo}/actions/oidc/customization/sub --jq .sub_claim_prefix"
  type        = string

  validation {
    # No wildcard can pass: the trust rules compare the whole subject.
    condition     = can(regex("^repo:[A-Za-z0-9-]+@[0-9]+/[A-Za-z0-9._-]+@[0-9]+$", var.github_subject_prefix))
    error_message = "github_subject_prefix must look like repo:OWNER@123/REPO@456."
  }
}

variable "budget_name" {
  description = "The $20 monthly budget the owner made by hand. Read, never created or changed."
  type        = string
  default     = "My Monthly Cost Budget"
}
