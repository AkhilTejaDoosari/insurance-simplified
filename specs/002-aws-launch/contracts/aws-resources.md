# Contract: what may exist in AWS (us-east-1)

| Stack | Resource | Rule |
|---|---|---|
| bootstrap | Budget $10 a month, email | first; never destroyed |
| bootstrap | State bucket | private, encrypted, versioned, locking on |
| bootstrap | GitHub identity provider and role | only this repository, `main` and the `production` environment |
| main | VPC, one public subnet, internet gateway | no NAT gateway |
| main | Firewall group | in: 443 and 80 from anywhere; nothing else |
| main | EC2 server, encrypted disk, Elastic IP | identity service version 2 required; no key pair |
| main | Server role | exactly the permissions in research §3 |
| main | ECR repository | tags cannot be overwritten; keeps the last 10 images |
| main | Secrets Manager secret | created empty; values typed by the owner |
| main | Uploads bucket | private, encrypted, public access blocked, versioning off, 1-day rule on `sessions/` |
| main | Vercel identity provider and role | this project's production only; read, write, delete, list on the uploads bucket |
| main | CloudWatch log groups (14 days), dashboard, alarms, SNS email topic | see [alerts.md](./alerts.md) |

Anything else in `terraform plan` stops the task. EKS, RDS, NAT gateways and GPUs are never created.
