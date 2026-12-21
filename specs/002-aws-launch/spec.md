# Feature Specification: AWS Launch

**Feature Branch**: `002-aws-launch`

**Created**: 2026-12-21

**Status**: Ready to build after feature 001. Not started: starting needs the owner's yes, and every cloud change
needs its own yes.

**Input**: Phase 5 of the owner's frozen definition of done (2026-12-21): "Public HTTPS address works; destroy and
rebuild tested; budget alert exists first; dashboard shows requests, errors, response time, agent cost." The web
app stays on Vercel; the engine goes to AWS; the database stays on Supabase.

**Words used here**: *engine* = the half that reads and checks PDFs. *Web app* = the half people see. *Sweep* = the
hourly job that deletes everything older than 24 hours. *Infrastructure as code* = the cloud setup written in files, so
it can be removed and rebuilt by command.

## Clarifications

### Session 2026-12-21

- Q: Uploaded PDFs live in Supabase storage today, with a tested 24-hour deletion. Keep them there or move them to
  an AWS S3 bucket? → A: Move uploads to S3.
- Q: Which monitoring: CloudWatch or Prometheus with Grafana? → A: CloudWatch, with email alerts.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Anyone can use the live site (Priority: P1)

A visitor opens the public address, tries the sample, uploads a plan document or uses the Plan Finder, and gets
confirmed values with proof, over a secure connection. Today's public site is an old version on a retired server.

**Why this priority**: This is the launch. Everything else supports it.

**Independent Test**: Follow the live-site checklist on a laptop and a phone.

**Acceptance Scenarios**:

1. **Given** the live address, **When** a visitor uploads one public SBC and agrees to AI reading, **Then** confirmed values
   appear, each opening its printed page.
2. **Given** the live address, **When** a visitor uses the Plan Finder, **Then** they get a comparison as in feature 001.
3. **Given** the engine's address, **When** it is opened without a secure connection, **Then** it moves to the secure one,
   and nothing but the secure and redirect ports answers.
4. **Given** something is wrong after launch, **When** the owner follows the undo steps, **Then** the previous version is back
   within 15 minutes.

---

### User Story 2 - Costs can't surprise the owner (Priority: P1)

The owner gets an email before the bill grows, and can remove everything and bring it back by command.

**Why this priority**: The owner pays personally. The budget alert must exist before anything that costs money.

**Independent Test**: Show the budget alert with nothing else built; later remove and rebuild the setup.

**Acceptance Scenarios**:

1. **Given** an empty AWS account, **When** the first step runs, **Then** a $10 monthly budget alert by email exists and no
   server does.
2. **Given** the running setup, **When** it is removed and rebuilt by command, **Then** the live-site checklist passes
   again and the budget alert was there the whole time.
3. **Given** the daily AI budget is used up, **When** a visitor uploads, **Then** they are told to come back later and no paid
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
2. **Given** a published version, **When** the owner approves it, **Then** it goes live and the live check passes.
3. **Given** a version that never becomes healthy, **When** it is deployed, **Then** the previous one is running again.

---

### User Story 5 - The owner can see how it is doing (Priority: P2)

One page shows requests, errors, response time, documents read, cost per document and agent runs; problems arrive by
email.

**Why this priority**: Without it, the owner learns about problems from visitors.

**Independent Test**: Open the page after a few runs; cause one error and get the email.

**Acceptance Scenarios**:

1. **Given** normal use, **When** the owner opens the dashboard, **Then** every listed number is there for the last day.
2. **Given** a burst of errors, an unreachable engine or a refused HealthCare.gov key, **When** it lasts 5 minutes, **Then** an
   email arrives.

### Edge Cases

- The server restarts: the engine, its spending records and the certificate come back without help.
- The HealthCare.gov key expires (every 60 days): an alert says so and one documented step replaces it.
- The store is down during an upload: the visitor gets "try again" and nothing is left half stored.
- An upload is under way during the switch of stores: it finishes or fails cleanly; it is not lost silently.
- The setup is removed while visitors use the site: the web app says the reading service is unavailable; the sample
  and home page still work.
- The certificate can't be issued because the address does not point to the server yet: the deploy stops with that reason.

## Requirements *(mandatory)*

### Functional Requirements

**Cost and rebuild**

- **FR-001**: A $10 monthly budget alert by email MUST exist before any other AWS resource and MUST survive a removal of
  the rest.
- **FR-002**: Every AWS resource MUST be described as code. A removal followed by a rebuild MUST be tested once.
- **FR-003**: EKS, RDS, NAT gateways and GPUs MUST NOT be created. Everything is in one region, us-east-1.
- **FR-004**: The live limits MUST be the owner's: $2 per UTC day for the site, $0.20 per document, 5 AI-read documents and 5 Plan
  Finder runs per visitor per day.

**Engine on AWS**

- **FR-005**: The engine and its reading worker MUST run on one small server and restart by themselves.
- **FR-006**: Only ports 443 and 80 MUST be open, 80 only to redirect. There MUST be no SSH; admin access goes through AWS's
  own session tool.
- **FR-007**: Keys MUST live in AWS's secret store, never in code, images, build logs or the setup's state file. The server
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

- **FR-015**: The web app MUST point to the new engine address and stay on Vercel. The database change that the new
  version needs MUST be applied before it.
- **FR-016**: The privacy notice MUST name everyone who receives data (Anthropic, Google, Amazon, HealthCare.gov, Supabase, Vercel)
  before AI reading is on.
- **FR-017**: A written live-site checklist MUST pass before the old server is switched off and the version is tagged.
- **FR-018**: Each step MUST have an undo step.

**Changes and scans**

- **FR-019**: Every push MUST run the existing checks plus a scan of dependencies for known weaknesses.
- **FR-020**: Changes on the main branch MUST build the engine image, scan it, and publish it without a long-lived AWS key.
- **FR-021**: A deploy MUST need the owner's approval, check health, and return to the previous version on failure.

**Seeing**

- **FR-022**: A dashboard MUST show requests, error rate, response time, documents read, cost per document, agent runs, agent
  time and agent cost.
- **FR-023**: Email alerts MUST fire for an unreachable engine, an error rate above 5% for 5 minutes, daily AI spend at 80% of
  the cap, unusual traffic (above 300 requests in 5 minutes), and a refused HealthCare.gov key.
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

## Assumptions

- The owner has an AWS account with a payment method and owns, or will buy, a domain name for the engine's address.
- The site stays non-commercial, so Vercel's free plan is allowed.
- A small server running all month will probably cost more than $10, so the alert may fire each month it stays on. The
  price is checked before building (T002), and the owner can remove the setup when not showing it.
- Supabase's free plan and its daily keep-alive stay as they are.
- Local development and automated tests keep using the local store; only the live site uses S3.
- Out of scope: Kubernetes, a second server, several regions, a staging copy, moving the database or the web app.
