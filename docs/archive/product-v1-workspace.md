HISTORY — not a plan, a rule or a status; the plan is specs/

# Product: the V1 workspace

Moved from `docs/product.md` §1 and §2 on 2026-12-26 (D-147), word for word. Its student-first user, the intake questions,
the five containers and the limit of three plans no longer describe the app.

## 1. What the product is

An evidence-grounded decision-support tool for **health insurance documents**.
A person uploads the plan PDFs they already have and gets an understanding of
what those documents actually say, a comparison of the differences that matter,
a clear list of what is uncertain, and a one-click path to the source page of
every material claim.

**Promise:** "We help you understand what your documents say, compare the
differences that matter, show you what is uncertain, and let you verify the
evidence yourself." We never promise to pick the best plan.

**Primary user:** an individual (students and international students are the
sharpest case) evaluating plans against personal constraints: age,
residency/country, visa/status, location, coverage dates. Desktop-first.

**V1 is health insurance only.** Auto, pet, home and renters come after V1
(any such work needs its own feature in `specs/`).

### Non-goals (V1)

Market-wide plan discovery or catalogs · purchasing or enrollment · medical
advice · claims assistance · choosing a plan or insurer for the user ·
multi-user workspaces · mobile-first optimization · a generic "chat with PDF".

## 2. Journey

`Welcome → Intake → Results Workspace` (D-002). Understand, compare, ask and
verify are capabilities of the workspace, not separate pages.

| Path | Input | Output |
| --- | --- | --- |
| **A — I have documents** | 1–5 PDFs + core context | One PDF: a document-specific explanation, comparing its tiers where present. 2–5 PDFs: side-by-side comparison of plans and tiers. |
| **B — I don't know where to start** | Context only | Requirements checklist, criteria to evaluate, documents to obtain, and a path back to Path A. **Never** discovers, ranks or pretends to search plans. |

Core context: age, residency/location, visa/status where relevant, coverage
dates. Never name, phone or email (D-004). Context needed later is requested
inline as `NEEDS YOUR INPUT`; intake is never restarted (D-008).

### Workspace composition (V1.1, approved)

1. **Personalized overview first:** at most three distinct, evidence-grounded,
   high-impact findings (applicability conflicts and material costs first),
   plus key costs and at most three verification actions. No invented
   upsides, winners or suitability scores.
2. **At most five top-level containers:** My Fit · My Costs · Coverage ·
   Limits & Risks · Evidence & Actions. Containers are navigation, not a
   limit on information: document-specific groups nest inside them, and no
   validated fact is dropped to fit them. Empty or purely repetitive groups are
   hidden; repeated "not stated" messages are consolidated.
3. **Dynamic comparison table** below the containers (rules in `experience.md`).
4. **Evidence & Actions** holds verify-before-enrolling items and plan
   contacts (phone, email, website only, grouped by logical plan, only from the
   uploaded documents).
5. **Chat on demand** and **PDF export**, both bound to the same selection.

Up to **three** source-proven plans are shown side by side; when documents
prove more, the user picks which three. Non-selected plans stay in the
inventory, never silently dropped or merged.

