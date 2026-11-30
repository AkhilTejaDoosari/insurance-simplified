// Required trust-boundary acceptance tests TB-1..TB-4 (docs/evidence-core.md §5).
// Each runs against application code and fails when its guard is removed. Titles carry
// the exact "Attack" and "Must hold" text from the specification; do not paraphrase them.
// TB-2 and TB-4 are the V2 forms (owner #38 option a, D-061): the web surfaces here, the
// engine's not-covered facts in engine/tests/test_trust_boundary_v2.py.
import { describe, it } from "vitest";

describe("trust boundary (evidence-core.md §5, INV-EC-09 source binding)", () => {
  it(
    "TB-1 — Attack: Provision with plan-name and period evidence not bound to real source blocks — Must hold: Persisting it is refused; nothing is stored",
    async () => (await import("./m7b-trust-boundary")).runTb1(),
  );
  it(
    'TB-2 — Attack: Caller- or model-built "covered" or "not applicable" for an exclusion that names the service (chat request fields, reader or judge output, a saved field) — Must hold: No surface says covered: the engine\'s not-covered fact stands, or "Couldn\'t confirm"',
    async () => (await import("./m7b-trust-boundary")).runTb2V2(),
    30_000,
  );
  it(
    'TB-3 — Attack: Saved result altered after issue (value, plain words or printed words), shown on the V2 results screen, its chat answer and export — Must hold: Each surface shows "Couldn\'t confirm" and never the altered value',
    async () => (await import("./m7b-trust-boundary")).runTb3(),
    30_000,
  );
  it(
    'TB-4 — Attack: Exclusion list empty or partial (the reader\'s or the saved result\'s) and declared complete, while the document prints an exclusion naming the service — Must hold: Never covered and never "not mentioned": the not-covered facts equal the exclusions the pages print; a dropped one is "Couldn\'t confirm" with its page',
    async () => (await import("./m7b-trust-boundary")).runTb4V2(),
    30_000,
  );
});
