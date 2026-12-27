# Contract: what may exist in AWS (us-east-2)

| Stack | Resource | Rule |
|---|---|---|
| by hand | Budget $20 a month with email; anomaly alert $5 | exist already (owner, 2026-12-22); Terraform reads the budget by name and never creates, changes or imports either |
| bootstrap | Budget stop: its role and the "no wake" policy | what the stop may do; out of the main stack's reach |
| main | Budget stop at $14 actual: two actions on the existing budget | refuses new wakes and stops the server; they name the exact role and server, so they come with those |
| bootstrap | `terraform-deployer` role, `insurance-boot-boundary` policy | [deployer-role.md](./deployer-role.md) |
| bootstrap | State bucket | private, encrypted, versioned, locking on |
| bootstrap | GitHub identity provider (Vercel's goes with T048); GitHub roles for plan, apply and release | plan: `main`, read-only; apply and release: only the approved `production` environment ([deployer-role.md](./deployer-role.md)) |
| bootstrap | Role `insurance-boot-timer`; AWS's own role for API destinations | the first may only call the timer's address |
| website release | The hourly timer `insurance-app-hourly`: EventBridge rule, API destination, connection | calls the deletion on the live site; its password is kept by AWS in Secrets Manager and never in Terraform's state (D-151) |
| main | VPC, one public subnet, internet gateway | no NAT gateway |
| main | Firewall group | in: 443 and 80 from anywhere; nothing else |
| main | EC2 server (t3.medium, `standard` CPU credits), 20 GB encrypted disk, Elastic IP | off unless used; shutdown means stop, not delete; identity service version 2 required; no key pair |
| main | Server role | exactly the permissions in research §3 |
| main | ECR repository | tags cannot be overwritten; keeps the last 3 images |
| bootstrap | Three Parameter Store keys, `/insurance-app/...`, SecureString, standard tier (free) | created with a write-only placeholder, so no value is ever in state; the owner pastes the real ones in the AWS console; no GitHub role can read them |
| main | Uploads bucket | private, encrypted, public access blocked, versioning off, 1-day rule on `sessions/` |
| main | Website role (`insurance-app-web`) | trusted for Amplify only (D-148); read, write, delete, list on the uploads bucket; start this one server and read its state; it cannot stop or change it |
| main | CloudWatch log groups (14 days), dashboard, alarms, SNS email topic | see [alerts.md](./alerts.md) |

Every role in the main stack carries the boundary, which holds the us-east-2 lock (Bedrock's `us.` Regions excepted).

The same list as Terraform types is `infra/terraform/allowed-resources.txt`; `infra/ops/infra.sh` refuses a plan with any other type before
the owner is asked to approve.

Anything else in `terraform plan` stops the task. EKS, RDS, NAT gateways and GPUs are never created.
