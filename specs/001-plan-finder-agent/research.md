# Research: Plan Finder Agent

Checked 2026-12-21 against the official pages named below. "To confirm" items are settled by T004 with a recorded
real answer before any code depends on them.

## 1. HealthCare.gov Marketplace API

- **Decision**: call `https://marketplace.api.healthcare.gov/api/v1` with three operations: `GET /counties/by/zip/{zip}`,
  `POST /plans/search`, `GET /plans/{plan_id}?year=`. The key goes in the `apikey` query parameter.
- **Rationale**: the government's own API behind HealthCare.gov. Search takes `household.people[].age`, `market`,
  `place` (county code, state, ZIP) and `year`; prices are only calculated on calls that take household and place.
- **Consequences**: ZIP code and key are part of the web address, so addresses must never be logged or put in errors.
- **Limits**: keys are rate limited (no number published; it is in the answer's headers), and **expire every 60 days**
  with a new one sent by email. The API is meant for live use by websites, not for copying the data set.
- **To confirm (T004)**: which field holds the SBC link (`benefits_url` is expected; `brochure_url`,
  `formulary_url`, `network_url` are other documents), how a state with its own marketplace answers, and the plan
  year to use. Fallback for the link: the SBC address column in CMS's yearly plan data files.
- **Alternatives**: scraping insurer sites (unreliable, not allowed by many); the CMS files only (no prices by age).
- Source: developer.cms.gov/marketplace-api, .../key-request.html, .../api-spec.

## 2. Model on Bedrock

- **Decision**: Claude Haiku 5.5, `us.anthropic.claude-haiku-5-5`, called with the `anthropic[bedrock]` Python client in
  us-east-1.
- **Rationale**: the task is small (map needs to a fixed list, choose from a list). Haiku 5.5 supports tools. The plain
  model id does not run in us-east-1; the `us.` profile does. Same Messages format as the engine's existing client.
- **Access**: no form is needed for this model; the first call needs the AWS Marketplace subscribe permissions and a
  payment method, and can fail for about 15 minutes while access is set up.
- **Price**: the Bedrock price was not verified. T004 records it from the AWS price page into
  `ENGINE_PRICE_BEDROCK_IN/OUT`; with either one missing the agent does not run.
- **Logging**: Bedrock's invocation logging is optional. It stays off, because it would store the needs text.
- **Alternatives**: Sonnet 5.5 (dearer; only if the evaluation shows Haiku misses SC-003); boto3 `converse` (works, but a
  second message format to maintain).
- Source: AWS model cards for Haiku 5.5 and Sonnet 5.5; platform.claude.com Bedrock guide; AWS model-access page.

## 3. What the model may decide

- **Decision**: the model fills a structured answer: priority keys from `app/categories/dictionary.py`, up to 5 plan ids in
  order, and reason codes from a fixed list. Screen text is written by code.
- **Rationale**: closes the "agent states a coverage fact" hole completely, and makes tests exact.
- **Alternatives**: letting the model write explanations and checking them (a second trust problem for no gain).

## 4. Fetching SBCs safely

- **Decision**: the engine gets the link itself from plan details by plan id. Then: https only; host must equal the
  link's host or a redirect host on the same registered domain; resolve the name and refuse private, loopback and
  link-local addresses and connect to the address that was checked; at most 3 redirects, each re-checked; 20 MB;
  30 s; must start with `%PDF-`.
- **Rationale**: meets SEC-9's "controls". Connecting to the checked address stops a name that changes its answer
  between check and use.
- **Alternatives**: a fixed list of insurer sites (goes stale every year; hundreds of insurers).

## 5. Hidden instructions

- **Decision**: reuse the engine's existing hidden-instruction check for documents (D-090). For the agent: plan data and
  needs text are passed as marked data, the lookup list and limits are enforced in code, and the answer is
  schema-checked.
- **Rationale**: the limits hold even if the model is fooled.

## 6. Sessions, reading and limits

- **Decision**: the web app makes a normal session and stores each fetched PDF through the same functions uploads use
  (row first, then object), then queues the existing jobs with AI consent. No priority or input is written to
  `context_json`; priorities go back to the browser and live there.
- **Rationale**: deletion, results, chat and export work unchanged.
- **Caching**: only plan details by plan id, for 10 minutes, in memory. Nothing keyed on ZIP code, county or age.

## 7. Time

- **Decision**: one request picks the plans and fetches their documents at the same time; the page then shows the plans at
  once and each result as its document is read.
- **Rationale**: one SBC takes about 157 s and the worker reads one at a time, so three take about 8 minutes.
- **Alternatives**: a second request for the documents (the browser would hold the plan list; more states to test); more
  workers (belongs to server sizing in feature 002; parked).

## 8. Is this the right document?

- **Decision**: read the plan name and coverage period from the SBC's first page. The year must be the plan year. Names are
  compared in lower case without punctuation, the insurer's name and general words (plan, health, insurance); every
  number, metal level and plan type in either name must be in both, and the other words of the shorter name must be in the
  longer. Anything else is "wrong plan".
- **Rationale**: a neighbouring plan's SBC looks right and is wrong. Refusing a good one costs a plan; accepting a wrong one
  breaks principle II.
- **To confirm (T004)**: at least 5 real pairs of HealthCare.gov name and printed name. If the rule refuses most of them,
  stop and bring the pairs to the owner.
