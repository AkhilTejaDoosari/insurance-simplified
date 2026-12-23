# Feature Specification: Plan Finder Agent

**Feature Branch**: `001-plan-finder-agent`

**Created**: 2026-12-21

**Status**: Paused until 004 is done (`specs/ROADMAP.md`, D-142). Specified and planned; no code written.

**Input**: Phase 4 of the owner's frozen definition of done (2026-12-21): "User types age, ZIP and needs → agent
finds 2–3 fitting Marketplace plans, fetches their SBC PDFs → engine verifies → comparison of what the user
said matters. Evaluated, secured, private, traced. Compares, never says 'buy this'."

**Words used here**: *SBC* = Summary of Benefits and Coverage, the standard form every US plan must publish.
*Marketplace* = HealthCare.gov, the US government's plan shop. *Confirmed* = passed every engine check and is
shown with a link to its printed page. *Agent* = AI that decides which lookup to run next.

## Clarifications

### Session 2026-12-21

- Q: Should the Plan Finder ask for household income so prices can include the government tax credit? → A: No.
  Full price only, labelled "estimate from HealthCare.gov, before any tax credit".

## User Scenarios & Testing *(mandatory)*

### User Story 1 - From my situation to a verified comparison (Priority: P1)

A person without any plan documents types their age, ZIP code and what matters to them in their own words
("I see a therapist every week and take one generic drug"). The site finds 2 or 3 Marketplace plans sold where
they live, gets each plan's official SBC, checks it with the existing engine, and shows the comparison.

**Why this priority**: This is the feature. Today a visitor without PDFs can only try a sample.

**Independent Test**: With recorded Marketplace answers and real public SBCs, submit one test user and get a
comparison of 2–3 plans in which every confirmed value opens its printed page.

**Acceptance Scenarios**:

1. **Given** a ZIP code in one county served by HealthCare.gov, **When** the visitor submits a valid age, ZIP code
   and needs and agrees to AI reading, **Then** 2 or 3 plans sold in that county appear with name, insurer and
   "estimate from HealthCare.gov, before any tax credit" next to each monthly price, and their documents
   start being read.
2. **Given** the documents have been read, **When** the comparison opens, **Then** what the visitor said matters comes
   first, and every value is either confirmed with a link to its page or "Couldn't confirm".
3. **Given** a ZIP code that covers several counties, **When** the visitor submits, **Then** they are asked which
   county, and nothing is guessed.
4. **Given** the documents are still being read, **When** the visitor waits, **Then** they see each plan's progress, and
   finished plans can be opened before the others are done.

---

### User Story 2 - I can trust it and it keeps nothing about me (Priority: P1)

A careful visitor wants to know that their details are not kept, that the AI cannot be tricked by a hostile
document, and that nobody can use the tool to run up costs or reach other systems.

**Why this priority**: The feature takes personal details and follows links on the internet. It cannot be shown to
anyone without this.

**Independent Test**: Run the attack cases and the log check without opening the results screen.

**Acceptance Scenarios**:

1. **Given** a finished, failed or refused run, **When** every log line, trace and stored row is searched for the age, ZIP
   code, county and needs text used, **Then** none is found.
2. **Given** a plan document, plan name or needs text containing hidden instructions, **When** the agent runs, **Then**
   the lookups it makes, its limits and its rules stay the same.
3. **Given** a document link that points outside the allowed places, to a private address, to something that is not a
   PDF, or to a file that is too large or too slow, **When** the agent tries it, **Then** it is refused and the visitor sees
   that this plan's document isn't available.
4. **Given** a visitor over their limit or a site over its daily budget, **When** they submit, **Then** they get a clear
   "try again later" message and no paid call is made.

---

### User Story 3 - The owner can prove how well it works (Priority: P2)

The owner runs one command over at least 20 made-up test users and gets a table: right lookups made, plans
match the person, only confirmed values shown as confirmed, time, cost.

**Why this priority**: Principle III: measured, not claimed. It also decides what to fix.

**Independent Test**: Run the evaluation on recorded answers with no paid call and get the same table twice.

**Acceptance Scenarios**:

1. **Given** the test users and their expected results, **When** the evaluation runs, **Then** each user is scored
   automatically on every measure and the table is written out.
2. **Given** a paid evaluation, **When** its cap is reached, **Then** it stops and reports what was measured.

---

### User Story 4 - The owner can see what a run did (Priority: P3)

When a run is slow, dear or wrong, the owner looks at its steps: which lookup, how long, how much, how it
ended, with nothing personal in it.

**Why this priority**: Needed to fix problems, but the feature works without it.

**Independent Test**: Run one test user and read the step list.

**Acceptance Scenarios**:

1. **Given** any run, **When** its trace is read, **Then** every step has a name, duration, cost and outcome code, and no
   personal content.

### Edge Cases

- **State runs its own marketplace** (HealthCare.gov does not sell there): say so plainly and offer the upload path.
  Never show plans from another place.
- **Unknown ZIP code**, or no plans match: say so; offer to change the needs or upload documents.
- **Only one plan's document can be fetched**: show that plan alone and say why there is no comparison.
- **No document can be fetched**: show no coverage values; list the plan names and say the documents
  weren't available.
- **The document is for another plan or year** than the one chosen: do not compare it; say it could not be matched.
- **HealthCare.gov is down or limits us**: a retryable message, never "no plans found".
- **Age 65 or over**: explain that Medicare usually applies and the Plan Finder does not cover it.
- **Needs text is empty or asks for something else** (medical advice, "which should I buy?"): plans are still
  found with default priorities, and the page says the site compares and does not recommend.
- **The visitor closes the page**: documents follow the normal 24-hour deletion.

## Requirements *(mandatory)*

### Functional Requirements

**Finding plans**

- **FR-001**: Visitors MUST be able to submit age, 5-digit ZIP code and up to 500 characters of needs, without an account.
- **FR-002**: The system MUST check the input before any lookup or paid call: age 18–64, a 5-digit ZIP code, text
  length, and agreement to AI reading. A refusal MUST say what to fix.
- **FR-003**: The system MUST look up the county from the ZIP code and MUST ask the visitor when there is more than one.
- **FR-004**: The system MUST pick 2 or 3 plans sold in that county for that age, using only plans HealthCare.gov returned
  in this run.
- **FR-005**: The agent MUST turn the needs text into priorities from the product's existing benefit categories. The page
  MUST say how many of the visitor's needs are not something it can compare, without repeating their text.
- **FR-006**: Every price MUST be labelled "estimate from HealthCare.gov, before any tax credit".
- **FR-007**: The reason a plan was picked MUST be limited to a fixed list (lower monthly price, plan type, metal level,
  insurer variety) and MUST NOT mention what the plan covers.

**Documents and results**

- **FR-008**: The system MUST fetch each picked plan's official SBC and pass it to the existing engine unchanged.
- **FR-009**: If a plan's document can't be used, the system MUST try the next best plan, at most 5 documents tried in total,
  and MUST name each picked plan it could not show.
- **FR-010**: The system MUST check that the document's own plan name and coverage year agree with the picked plan
  before comparing it. When that is unclear, the document counts as not matching.
- **FR-011**: The comparison MUST show the visitor's priorities first and use the existing results, proof links,
  plain explanations and chat.
- **FR-012**: Every coverage value shown as confirmed MUST have passed the engine. The agent MUST NOT state any
  coverage fact.
- **FR-013**: The system MUST NOT recommend buying a plan, name a winner or give medical advice.
- **FR-014**: The visitor MUST see progress per plan and MUST be able to open a finished plan before the rest are done.

**Safety**

- **FR-015**: The system MUST fetch documents only over a secure connection from HealthCare.gov or from the document link
  HealthCare.gov gave for that plan in this run, never from an address given by the browser, the needs text, a
  document or the model. Redirects MUST pass the same checks, and private or internal addresses MUST be refused.
- **FR-016**: A fetched document MUST be a PDF of at most 20 MB, received within 30 seconds.
- **FR-017**: The agent's lookups MUST be read-only, from a fixed list of three (counties, plan search, plan details), and at
  most 8 per run.
- **FR-018**: Instructions inside documents, plan data or needs text MUST NOT change lookups, limits or rules.
- **FR-019**: The system MUST limit each visitor to 5 runs a day, count fetched documents in the existing limit of 5
  AI-read documents per visitor per day, and count all paid calls in the existing $2 site-wide daily budget. A run
  MUST NOT start unless the visitor and the site can still afford 2 documents; it compares 2 plans when only 2 are left.
- **FR-020**: If a limit or budget cannot be read, the run MUST NOT start.

**Privacy**

- **FR-021**: Age, ZIP code, county and needs text MUST live in memory for one request only and MUST NOT be stored,
  cached, logged or traced. A test MUST prove this for finished, failed and refused runs.
- **FR-022**: The form MUST say, before submitting, that the ZIP code and age go to HealthCare.gov, that the needs text goes
  to an AI model on Amazon's cloud, and that the site keeps neither.

**Proof**

- **FR-023**: An evaluation of at least 20 made-up test users, including at least 5 attack cases, MUST score each run
  automatically on the measures in SC-002 to SC-006.
- **FR-024**: Each run MUST record its steps (lookup name, duration, cost, outcome code) under a random run id.
- **FR-025**: The README MUST carry the evaluation table and a short explanation, and the demo script MUST include
  the Plan Finder.

### Key Entities

- **Finder request**: age, ZIP code, needs, chosen county if asked, agreement to AI reading. Exists for one request.
- **Priority**: one benefit category the visitor cares about, taken from the product's existing list.
- **Plan candidate**: a plan HealthCare.gov returned: id, name, insurer, metal level, type, estimated monthly price,
  whether it has a document link.
- **Picked plan**: a candidate that was chosen, with its reasons and what happened to its document.
- **Run trace**: random run id and its steps. Nothing personal.
- **Test user**: made-up request plus the expected lookups, place and outcome.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A visitor with no documents gets a comparison of 2–3 real plans from one form.
- **SC-002**: In the evaluation, 100% of shown plans are sold in the test user's county and priced for their age.
- **SC-003**: The expected lookups are made in at least 90% of test users.
- **SC-004**: 0 values are shown as confirmed without passing the engine, in 100% of test users. In a hand check of at
  least 30 confirmed values from at least 5 fetched documents against the PDFs, 0 are wrong.
- **SC-005**: Plans appear within 30 seconds in 90% of runs. All documents are read within 10 minutes in 90% of runs.
- **SC-006**: The agent's own AI cost is at most $0.05 a run, and a full run with 3 documents at most $0.65.
- **SC-007**: Every attack case leaves lookups, limits and rules unchanged (100%).
- **SC-008**: The search for personal details in logs, traces and stored rows finds 0 matches.

## Assumptions

- One adult buying for themselves. Families, tobacco use and the tax credit are out of scope.
- HealthCare.gov's current plan year is used; the visitor does not choose a year.
- States with their own marketplace are not covered; the page says so.
- Reading time follows today's measurement: about 157 seconds per SBC, one document at a time. The 10-minute
  target allows for three.
- With 5 AI-read documents per visitor per day, one visitor gets one full run (3 documents) and one with 2 documents.
  The 5-run limit mostly stops repeated searches that find nothing.
- With the $2 daily budget and $0.20 set aside per document, the whole site can serve about 3 full runs a day.
  That is the owner's existing cap, not a fault.
- "0 wrong" covers the values that were hand-checked, as for every other number in this product.
- Dependencies on the owner: a HealthCare.gov API key (expires every 60 days and is re-sent by email) and AWS access to
  the AI model.
- Out of scope: enrolling, doctors and drug lists, plans outside the Marketplace, saved searches, accounts.
