# Contract: dashboard and alerts

**Dashboard** (last 24 hours by default): requests · error rate · response time (median and 95th percentile) · documents
read · cost per document · agent runs · agent time · agent cost. `/health` calls are left out of requests, errors and
response time; they only feed the "unreachable" alarm.

| Alert | Fires when | Channel |
|---|---|---|
| Engine unreachable | the health check fails for 5 minutes | existing GitHub job, plus a CloudWatch alarm when no request line arrives from its own check |
| Errors | 5xx above 5% for 5 minutes, with at least 20 requests | CloudWatch → email |
| Traffic | more than 300 requests in 5 minutes | CloudWatch → email |
| HealthCare.gov key refused | 1 refusal | CloudWatch → email |
| Daily AI spend | 80% of the $2 cap | existing GitHub job |
| AWS bill | 80% of $10 actual, 100% forecast | AWS Budgets → email |
