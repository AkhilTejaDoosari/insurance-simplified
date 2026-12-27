# Contract: dashboard and alerts

**Dashboard** (last 24 hours by default): requests · error rate · response time (median and 95th percentile) · documents
read · cost per document · AI spend this month. `/health` calls are left out of requests, errors and
response time; they only feed the "unreachable" alarm.

| Alert | Fires when | Channel |
|---|---|---|
| Engine does not wake | a wake was asked for and the engine does not answer within 10 minutes | existing GitHub job. Asleep is healthy: the job never wakes the server |
| Server on too long | running 6 hours in one UTC day | CloudWatch → email |
| Errors | 5xx above 5% for 5 minutes, with at least 20 requests | CloudWatch → email |
| Traffic | more than 300 requests in 5 minutes | CloudWatch → email |
| Daily AI spend | 80% of the daily cap ($2; $15 while testing, D-157) | existing GitHub job |
| Monthly AI spend | 80% of the $15 cap | the same GitHub job |
| AWS bill | the owner's $20 budget; $14 actual also stops the server, because AWS may use at most $15; AI is billed outside AWS | AWS Budgets → email |
| Unusual AWS cost | $5 above normal | AWS anomaly alert → email (made by hand) |
