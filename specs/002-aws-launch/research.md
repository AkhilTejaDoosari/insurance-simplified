# Research: AWS Launch

Checked 2026-12-21. Items marked "to confirm" are settled by the named task before anything depends on them.

## 1. Server

- **Decision**: one EC2 server with 4 GB of memory (t3.medium class), Amazon Linux 2023, an encrypted disk, a fixed public
  address, Docker Compose.
- **Rationale**: a read peaked at 276 MB for 10 pages and 607 MB for 43 pages; engine and worker each have a 2 GB limit.
  4 GB fits both without swapping. The Compose file already runs them locked down.
- **To confirm (T002)**: today's monthly price for the server, disk and address. It is probably above the $10 alert.
  If the owner wants to stay under it, a 2 GB server with 768 MB limits is the fallback, tested with a 43-page PDF.
- **Alternatives**: ECS Fargate (dearer when always on, new deploy path); Kubernetes (ruled out).

## 2. Budget first, and it survives

- **Decision**: a `bootstrap` stack with `aws_budgets_budget` (monthly, $10, emails at 80% actual and 100% forecast), the
  state bucket and GitHub's identity. The main stack keeps its state in that bucket with S3 locking.
- **Rationale**: FR-001 and FR-002 together need two stacks. S3 locking needs Terraform 1.10; today's files say 1.9.

## 3. Admin access and keys

- **Decision**: SSM Session Manager for admin, no SSH port. Keys in Secrets Manager; Terraform creates the empty secret and
  the owner types the values, so they never reach the state file. The deploy script reads them into a memory-only file.
- **Server role**: call Claude Haiku 5.5 on Bedrock (`bedrock:InvokeModel` on the `us.` profile and its models), read that one
  secret, pull images, write logs, SSM. No S3 access: the worker gets PDFs from the web app.
- **Note**: containers need the server's identity service, so its hop limit is 2 and version 2 is required.

## 4. Uploads on S3

- **Decision**: a third adapter behind the existing `ObjectStore`, `PrefixObjects` and `SampleObjectStore` interfaces, chosen
  by `OBJECT_STORE_PROVIDER=s3`. Create-only writes use S3's "only if absent" condition. Browser uploads use a signed
  PUT that fixes the key, type and exact size.
- **Access from Vercel**: Vercel gives each function an identity token; AWS exchanges it for short-lived access to one role
  (`awsCredentialsProvider` from `@vercel/oidc-aws-credentials-provider`). The role trusts only this project's production
  environment. **To confirm (T013)**: that the free plan includes it. If not, stop and ask: the alternative is a stored key,
  which FR-012 forbids.
- **Deletion**: S3's own rule works in whole days and can lag, so it is only the second net (1 day on `sessions/`). The hourly
  sweep stays the promise. Versioning stays off, so a deleted file is gone.
- **The switch**: the new web version deletes only from S3, so files left in Supabase Storage from before must be removed
  separately 24 hours later (FR-014).
- **Alternatives**: keep Supabase Storage (recommended to the owner; the owner chose S3).
- Source: vercel.com/docs/oidc/aws, vercel.com/docs/oidc/reference.

## 5. HTTPS

- **Decision**: Caddy, already in the Compose file, gets the certificate by itself. The owner points a name (for example
  `engine.<domain>`) at the fixed address. The web calls it for comparisons and the Plan Finder.
- **Alternatives**: AWS load balancer (monthly cost bigger than the server's).

## 6. Releases

- **Decision**: a push runs today's checks plus `pip-audit` and `npm audit`. On `main`, a second workflow builds the image,
  scans it with Trivy, pushes it to ECR through GitHub's identity, then waits in the GitHub environment `production` for
  the owner's approval and runs `deploy.sh` on the server through SSM. The script's existing health check and rollback stay.
- **Blocking level**: high and critical weaknesses that have a fix. Exceptions need a dated line in the scan's ignore file.

## 7. Monitoring

- **Decision**: container logs go to CloudWatch (14 days). The engine writes one JSON line per request, document and agent run
  with numbers only; CloudWatch metric filters turn them into the dashboard and alarms; SNS sends the email.
- **Kept**: the existing GitHub jobs for site health, daily spend and the sweep.
- **Alternatives**: Prometheus and Grafana (the owner chose CloudWatch).

## 8. HealthCare.gov key

- **Fact**: keys expire every 60 days; a new one is emailed. **Decision**: an alarm on refused calls plus a one-step runbook
  (put the new value in the secret, restart).

## 9. Destroy and rebuild really work

These points are known AWS behaviour, not looked up for this plan; T007 checks them in the provider's documentation.

- A bucket with files and a registry with images refuse to be destroyed unless the setup allows it, and a deleted secret keeps its
  name reserved for days. **Decision**: allow removal with contents for the uploads bucket and registry (contents live 24
  hours at most, or can be rebuilt) and no waiting period for the secret.
- **Rebuild list**: apply → owner types the keys again → owner points the domain at the new fixed address → publish the image
  → deploy → seed the sample → checklist. Visitors' files in the bucket are lost, so do it when nobody is using the site.
- The budget alert, state bucket and GitHub identity are in the other stack and stay.
