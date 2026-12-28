# Feature Specification: AWS Launch

**Feature Branch**: `002-aws-launch`

**Created**: 2026-12-21

**Status**: Active (`specs/ROADMAP.md`, D-142). The Plan Finder is paused, so the site launches without it. Every cloud change
needs its own yes.

**Input**: Phase 5 of the owner's frozen definition of done (2026-12-21): "Public HTTPS address works; destroy and
rebuild tested; budget alert exists first; dashboard shows requests, errors, response time, agent cost." The web
app, the engine and the database go to AWS (D-148, D-149).

**Words used here**: *engine* = the half that reads and checks PDFs. *Web app* = the half people see. *Sweep* = the
hourly job that deletes everything older than 24 hours. *Infrastructure as code* = the cloud setup written in files, so
it can be removed and rebuilt by command.

## Clarifications

### Session 2026-12-21

- Q: Uploaded PDFs live in Supabase storage today, with a tested 24-hour deletion. Keep them there or move them to
  an AWS S3 bucket? → A: Move uploads to S3.
- Q: Which monitoring: CloudWatch or Prometheus with Grafana? → A: CloudWatch, with email alerts.

### Session 2026-12-22

- Q: Which Region? → A: us-east-2 only. The one exception is Bedrock, whose `us.` profile may use other US Regions.
- Q: How is the server paid for? → A: at most $20 a month in total, AI included: $5 for AI, $15 for AWS (since 2026-12-27 $30: AI $15, D-157). The server sleeps and wakes when a visitor needs it.
- Q: Who creates the budget? → A: it exists: $20 a month, plus an anomaly alert at $5, both made by hand. Terraform must not
  make a second one.
- Q: Who runs Terraform? → A: only GitHub Actions, after the owner clicks Approve, as a `terraform-deployer` role with only the
  needed services. The Mac can only look. The owner's admin user applies the bootstrap stack once.
- Q: Where do keys live? → A: SSM Parameter Store, SecureString (free), not Secrets Manager.
- Q: Is about 2 minutes of waiting for a sleeping server acceptable? → A: yes.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Anyone can use the live site (Priority: P1)

A visitor opens the public address, tries the sample or uploads a plan document, and gets
confirmed values with proof, over a secure connection. Today's public site is an old version on a retired server.

**Why this priority**: This is the launch. Everything else supports it.

**Independent Test**: Follow the live-site checklist on a laptop and a phone.

**Acceptance Scenarios**:

1. **Given** the live address, **When** a visitor uploads one public SBC and agrees to AI reading, **Then** confirmed values
   appear, each opening its printed page.
2. **Given** the engine's address, **When** it is opened without a secure connection, **Then** it moves to the secure one,
   and nothing but the secure and redirect ports answers.
3. **Given** something is wrong after launch, **When** the owner follows the undo steps, **Then** the previous version is back
   within 15 minutes.

---

### User Story 2 - Costs can't surprise the owner (Priority: P1)

The owner gets an email before the bill grows, and can remove everything and bring it back by command.

**Why this priority**: The owner pays personally. The budget alert must exist before anything that costs money.

**Independent Test**: Show the budget alert with nothing else built; later remove and rebuild the setup.

**Acceptance Scenarios**:

1. **Given** the owner's $20 budget and anomaly alert, **When** the first step runs, **Then** both are unchanged, there is still
   one budget, and no server exists.
2. **Given** the running setup, **When** it is removed and rebuilt by command, **Then** the live-site checklist passes
   again and the budget alert was there the whole time.
3. **Given** nobody has used the site for 20 minutes, **When** the owner looks in AWS, **Then** the server is stopped.
4. **Given** the AWS bill reaches $14 in a month, **When** a visitor uploads, **Then** the server does not start and the visitor is
   told that reading is unavailable.
5. **Given** the daily or monthly AI budget is used up, **When** a visitor uploads, **Then** they are told to come back later and no paid
   call is made.

---

### User Story 3 - Uploads are private and really deleted (Priority: P1)

A visitor's PDF is stored privately, reachable only by their own session, and gone after 24 hours or when they close.

**Why this priority**: Moving uploads changes where private files live. The deletion promise must not break for a day.

**Independent Test**: Upload, close, look in the store; upload, let it expire, look again; try to open another
session's file.

**Acceptance Scenarios**:

1. **Given** an uploaded PDF, **When** the visitor closes the session, **Then** the file is gone from the store at once.
2. **Given** an upload older than 24 hours, **When** the hourly sweep runs, **Then** the file and everything read from it are gone.
3. **Given** the store's address for a file, **When** anyone opens it without permission, **Then** it is refused.
4. **Given** files left in the old store at the switch, **When** 24 hours have passed, **Then** the old store holds no visitor file.

---

### User Story 4 - Every change is tested before it goes live (Priority: P2)

The owner merges a change; tests and security scans run; the new engine version goes live after the owner
approves, and goes back by itself if it isn't healthy.

**Why this priority**: The first launch can be done by hand; safe repeats need this.

**Independent Test**: Merge a harmless change and watch it reach the live engine; then try one that fails its health check.

**Acceptance Scenarios**:

1. **Given** a change with a failing test or a serious known weakness, **When** it is pushed, **Then** nothing is published.
2. **Given** a version that passed its scan, **When** the owner approves it, **Then** it is published, goes live and the live check passes.
3. **Given** a version that never becomes healthy, **When** it is deployed, **Then** the previous one is running again.

---

### User Story 5 - The owner can see how it is doing (Priority: P2)

One page shows requests, errors, response time, documents read, cost per document and AI spend; problems arrive by
email.

**Why this priority**: Without it, the owner learns about problems from visitors.

**Independent Test**: Open the page after a few runs; cause one error and get the email.

**Acceptance Scenarios**:

1. **Given** normal use, **When** the owner opens the dashboard, **Then** every listed number is there for the last day.
2. **Given** a burst of errors, or an engine that does not wake, **When** it lasts 5 minutes, **Then** an
   email arrives.

### Edge Cases

- A visitor arrives while the server sleeps: the page says the reader is starting and about how long; the upload waits, it is
  not lost. The AI consent choice appears once the engine answers, because the engine decides whether it is offered.
- A comparison is asked for after the server fell asleep: it wakes the server and is repeated, not shown as an error.
- The server is told to sleep while a document is being read: it finishes first.
- Bots open the site: opening a page never wakes the server; only a visitor's action does, within the visitor limits.
- The server restarts: the engine, its spending records and the certificate come back without help.
- The store is down during an upload: the visitor gets "try again" and nothing is left half stored.
- An upload is under way during the switch of stores: it finishes or fails cleanly; it is not lost silently.
- The setup is removed while visitors use the site: the web app says the reading service is unavailable; the sample
  and home page still work.
- The certificate can't be issued because the address does not point to the server yet: the deploy stops with that reason.

## Requirements *(mandatory)*

### Functional Requirements

**Cost and rebuild**

- **FR-001**: The owner's $20 monthly budget alert by email MUST exist before any other AWS resource and MUST survive a removal of
  the rest. It and the $5 anomaly alert were made by hand; Terraform MUST NOT create, change or duplicate them.
- **FR-002**: Every other AWS resource MUST be described as code. A removal followed by a rebuild MUST be tested once.
- **FR-003**: EKS, RDS, NAT gateways and GPUs MUST NOT be created. Everything is in one region, us-east-2, enforced by
  a permission lock and not only by habit. The lock lets Bedrock calls reach us-east-1, us-east-2 and us-west-2, nothing else.
- **FR-004**: The live AI limits MUST be the owner's: $15 per UTC month and, inside it, $2 per UTC day for the site (the day is lifted for the test period only, D-157); $0.30 per
  document; 5 AI-read documents per visitor per day (lifted for the test period only, D-155). Both providers' own monthly limits are set as a backstop.
- **FR-025**: The total, AI included, MUST stay at or under $30 a month: AWS at most $15, AI at most $15 (D-157). At $14 of AWS the server MUST be stopped and MUST NOT start again until the
  next month or the owner's decision.
- **FR-026**: The server MUST be off when nobody needs it: it wakes on a visitor's action, stops after 20 minutes without use, and
  runs at most 6 hours per UTC day (12 for the test period only, D-158). Health checks MUST NOT wake it.
- **FR-027**: Terraform MUST run as a role limited to the services this feature uses, in us-east-2, with EKS, RDS, NAT gateways and
  GPUs refused. It MUST run only from the GitHub workflow, after the owner's approval there; no AWS credentials that can change
  anything live on the owner's computer. The admin user is used only for the bootstrap stack, after the owner's yes.

**Engine on AWS**

- **FR-005**: The engine and its reading worker MUST run on one small server and start by themselves after every wake.
- **FR-006**: Only ports 443 and 80 MUST be open, 80 only to redirect. There MUST be no SSH; admin access goes through AWS's
  own session tool.
- **FR-007**: Keys MUST live in AWS Parameter Store as SecureString, never in code, images, build logs or the setup's state file. The server
  gets only the permissions it uses.
- **FR-008**: Spending records MUST survive restarts and new versions.

**Uploads**

- **FR-009**: Uploaded PDFs, fetched SBCs and the sample MUST be stored in a private, encrypted S3 bucket with all public
  access blocked.
- **FR-010**: Closing a session, a failed upload and the hourly sweep MUST delete from S3 exactly as they do today, including
  files no record names.
- **FR-011**: A rule on the bucket MUST delete visitor files by itself as a second safety net. The sweep stays the main one,
  because the bucket's own rule can run up to a day late.
- **FR-012**: The web app MUST reach the bucket with short-lived access, without a stored AWS key.
- **FR-013**: Large files MUST still go straight from the browser to the store with a one-time address limited to one file
  and a short time.
- **FR-014**: Visitor files in the old store MUST be gone 24 hours after the switch, and this MUST be checked.

**Going live**

- **FR-015**: The web app MUST point to the new engine address and run on AWS (D-148). The database change that the new
  version needs MUST be applied before it.
- **FR-016**: The privacy notice MUST name everyone who receives data (Anthropic, Google, Amazon)
  before AI reading is on.
- **FR-017**: A written live-site checklist MUST pass before the old server is switched off and the version is tagged.
- **FR-018**: Each step MUST have an undo step.

**Changes and scans**

- **FR-019**: Every push MUST run the existing checks plus a scan of dependencies for known weaknesses.
- **FR-020**: Changes on the main branch MUST build the engine image and scan it. After the owner's approval it is published, without a long-lived AWS key.
- **FR-021**: A deploy MUST need the owner's approval, check health, and return to the previous version on failure.

**Seeing**

- **FR-022**: A dashboard MUST show requests, error rate, response time, documents read, cost per document and AI
  spend this month.
- **FR-023**: Email alerts MUST fire for an engine that does not wake, an error rate above 5% for 5 minutes, daily or monthly AI spend
  at 80% of its cap, and unusual traffic (above 300 requests in 5 minutes).
- **FR-024**: Logs MUST contain no document text, no visitor input and no secret, and MUST be deleted after 14 days.

### Key Entities

- **Setup**: the described cloud resources, split into a part that always stays (budget, state) and a part that can be removed.
- **Release**: one tested engine version, named by its commit.
- **Stored file**: a session's PDF, named by session and document, private, at most 24 hours old (plus sweep delay).
- **Alert**: a condition, how long it lasts, and the email it sends.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The public address passes the live-site checklist on a laptop and a phone.
- **SC-002**: The live site shows the same share of confirmed values as measured locally on the two sample SBCs, with 0 wrong.
- **SC-003**: Remove and rebuild takes under 60 minutes, and the checklist passes afterwards.
- **SC-004**: From outside, only ports 443 and 80 answer (scan result).
- **SC-005**: No visitor file older than 26 hours exists in either store (checked on 3 days in a row).
- **SC-006**: A test alert reaches the owner's inbox within 10 minutes.
- **SC-007**: A deliberately broken version is rolled back with the engine unavailable for under 5 minutes.
- **SC-008**: A search of stored logs for visitor input and secrets finds 0 matches.
- **SC-009**: From asleep to ready takes under 3 minutes (measured 5 times).
- **SC-010**: The first full month costs at most $30 in total: AWS, Anthropic and Google together.

## Assumptions

- The owner has an AWS account with a payment method and owns, or will buy, a domain name for the engine's address.
- The site may be commercial; AWS Amplify's Basic plan does not forbid it (D-148).
- The $20 covers AWS and the live site's AI. Paid test runs (003, 004) have their own caps in their own boards. Prices: research §1, before tax and without counting new-account credits.
- Supabase's free plan and its daily keep-alive stay as they are for the old site, until the new one passes its checks (D-149).
- Local development and automated tests keep using the local store; only the live site uses S3.
- Out of scope: Kubernetes, a second server, several regions, a staging copy.
