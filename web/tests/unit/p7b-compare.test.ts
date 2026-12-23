/**
 * P7b-2 (D-065 "switches to engine data at P5"; engine side D-070): the comparison
 * sections, importance groups (incl. admin), the "Differs" / "Different basis" markers and
 * every cell come from the engine's POST /v1/compare, joined back onto the session's facts
 * after the read-back gate. The web never groups or marks rows itself; when the engine is
 * not there, refuses, or its answer can't be proven, the screen says it couldn't compare.
 * Invented plans only: no real document text.
 */
import React, { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { postToEngine } from "@/app/lib/engine/http";
import { setEngineServerControl, type EngineServer } from "@/app/lib/engine/wake";

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("@/app/lib/engine/http", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/engine/http")>()),
  postToEngine: vi.fn(),
}));

import { POST } from "@/app/api/compare/route";
import { bindPlans, CompareRefused, toCompareView, type CompareView } from "@/app/lib/engine/compare-view";
import type { Extraction, V2Document, V2Fact } from "@/app/lib/engine/client";
import { bundleFromComparison, bundleFromEngine } from "@/app/demo/lib/demo-adapter";
import { demoModel, initialNeeds } from "@/app/demo/lib/demo-logic";
import { ResultsMain, type CompareState } from "@/app/demo/components/ResultsMain";
import { DemoContext } from "@/app/demo/components/shared";
import { createSession, deleteSession, SESSION_CAPABILITY_COOKIE, type SessionDocument } from "@/app/lib/session";
import { deleteComparisonResult, documentFingerprint, saveComparisonResult } from "@/app/lib/comparison-result-db";
import type { components } from "@/app/lib/engine/contract.gen";

(globalThis as { React?: typeof React }).React ??= React;

type Comparison = components["schemas"]["Comparison"];
type Cell = components["schemas"]["Fact"];

/* ------------------------------------------------------------------ invented documents */

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const PAGES_A = ["Made-Up Student Care Gold Silver", "Deductible $250 per Policy Year Gold $500 per Policy Year Silver", "Dental care page"];
const PAGES_B = ["Other Plan", "Deductible $300 per year"];

const value = (n: string) => ({
  kind: "amount" as const,
  number: n,
  currency: "USD",
  text: null,
  basis: "per_year" as const,
  year_kind: null,
  counts_toward_deductible: null,
});
const vf = (id: string, quote: string, page: number, n: string, o: Partial<V2Fact> = {}): V2Fact => ({
  id,
  label: "Deductible",
  column: "",
  state: "verified",
  quote,
  page,
  categoryKey: "ded",
  value: value(n),
  ...o,
});
const CATS = [{ key: "ded", name: "Deductible", tier: 1, order: 1, explain: "What you pay first." }];

const DOC_A: V2Document = {
  documentId: "da",
  filename: "made-up-a.pdf",
  pages: 3,
  levels: ["Gold", "Silver"],
  facts: [
    vf("a1", "$250 per Policy Year", 2, "250", { planLevel: "Gold" }),
    vf("a2", "$500 per Policy Year", 2, "500", { planLevel: "Silver" }),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
};
const DOC_B: V2Document = {
  documentId: "db",
  filename: "made-up-b.pdf",
  pages: 2,
  facts: [vf("b1", "$300 per year", 2, "300")],
  openItems: [],
  categories: CATS,
  categorySearch: {},
  checksIncomplete: false,
};
const ex = (sha: string, pages: number, levels: { id: string; name: string }[] = []): Extraction =>
  ({
    document_sha256: sha,
    pages,
    parser: { name: "made-up", version: "t" },
    facts: [],
    plan_levels: levels.map((l, i) => ({ ...l, order: i, evidence: [] })),
  }) as unknown as Extraction;
const EXTRACTIONS: Record<string, Extraction> = {
  da: ex(SHA_A, 3, [
    { id: "lvl-g", name: "Gold" },
    { id: "lvl-s", name: "Silver" },
  ]),
  db: ex(SHA_B, 2),
};
const SESSION_DOCS = [
  { documentId: "da", pages: PAGES_A, sha256: SHA_A },
  { documentId: "db", pages: PAGES_B, sha256: SHA_B },
];

const prov = { parser: { name: "made-up", version: "t" }, created_at: "2026-12-02T00:00:00Z" };
const cell = (planId: string, o: Partial<Cell>): Cell =>
  ({ id: "x", plan_id: planId, benefit_label: "Deductible", state: "verified", provenance: prov, ...o }) as Cell;
type Row = Comparison["rows"][number];
const row = (key: string, o: Partial<Row>): Row =>
  ({ key, label: "Deductible", category_key: "ded", group: "must_know", weight: 3, section: "in_all", cells: {}, markers: [], ...o }) as Row;

/* ------------------------------------------------------------------ binding the plans */

describe("the plans asked for are the session's own, level by printed name", () => {
  it("maps web plan ids onto engine plans with the level id the extraction names", () => {
    const { bindings, documents } = bindPlans(["da~1", "da~2", "db"], [DOC_A, DOC_B], EXTRACTIONS, SESSION_DOCS);
    expect(bindings.map((b) => b.request)).toEqual([
      { plan_id: "p1", document_sha256: SHA_A, level_id: "lvl-g" },
      { plan_id: "p2", document_sha256: SHA_A, level_id: "lvl-s" },
      { plan_id: "p3", document_sha256: SHA_B, level_id: null },
    ]);
    // the session's own page text, one per page, once per document
    expect(documents.map((d) => d.pages)).toEqual([PAGES_A, PAGES_B]);
  });

  it("refuses an unknown plan, a missing or foreign extraction, or a level it can't name", () => {
    const refused = (fn: () => unknown) => expect(fn).toThrow(CompareRefused);
    refused(() => bindPlans(["zz"], [DOC_A, DOC_B], EXTRACTIONS, SESSION_DOCS));
    refused(() => bindPlans(["da~1", "db"], [DOC_A, DOC_B], { db: EXTRACTIONS.db }, SESSION_DOCS));
    refused(() => bindPlans(["db"], [DOC_A, DOC_B], { db: ex(SHA_B, 5) }, SESSION_DOCS)); // not page for page
    refused(() => bindPlans(["db"], [DOC_A, DOC_B], { db: ex(SHA_A, 2) }, SESSION_DOCS)); // another document
    refused(() =>
      bindPlans(["da~1"], [DOC_A], { da: ex(SHA_A, 3, [{ id: "x", name: "Gold" }, { id: "y", name: "Gold" }]) }, SESSION_DOCS),
    );
    refused(() => bindPlans(["db"], [DOC_B], { db: ex(SHA_B, 2, [{ id: "x", name: "Gold" }]) }, SESSION_DOCS));
    refused(() => bindPlans(["db", "db"], [DOC_B], EXTRACTIONS, SESSION_DOCS));
  });
});

/* ------------------------------------------------------------------ joining the answer */

const bound = () => bindPlans(["da~1", "da~2", "db"], [DOC_A, DOC_B], EXTRACTIONS, SESSION_DOCS).bindings;
const answer = (rows: Row[]): Comparison => ({ plan_ids: ["p1", "p2", "p3"], rows });

describe("the engine's answer, joined onto the confirmed facts", () => {
  it("cells: a confirmed fact, couldn't confirm with its page, not mentioned only where the engine says so", () => {
    const view = toCompareView(
      answer([
        row("row-ded", {
          section: "in_all",
          markers: ["differs", "same_for_all_levels" as never],
          cells: {
            p1: cell("p1", { id: "a1" }),
            p2: cell("p2", { id: "a2" }),
            p3: cell("p3", { id: "b1" }),
          },
        }),
        row("row-dental", {
          label: "Dental care",
          category_key: null,
          group: "good_to_know",
          section: "in_some",
          cells: {
            p1: cell("p1", { id: "cc-1", state: "couldnt_confirm", check_page: 3 }),
            p2: cell("p2", { id: "cc-2", state: "couldnt_confirm", check_page: 3 }),
            p3: cell("p3", { id: "nm-3", state: "not_mentioned", mentioned_by_plan_ids: ["p1", "p2"] }),
          },
        }),
      ]),
      bound(),
      [DOC_A, DOC_B],
    );
    const [ded, dental] = view.rows;
    expect(ded.cells["da~1"]).toEqual({ kind: "fact", fact: DOC_A.facts[0] });
    expect(ded.cells.db).toEqual({ kind: "fact", fact: DOC_B.facts[0] });
    expect(ded.markers).toEqual(["differs"]); // the screen shows differs / different basis only
    expect(ded.explain).toBe("What you pay first.");
    expect(dental.cells["da~1"]).toEqual({ kind: "check", page: 3 });
    expect(dental.cells.db).toEqual({ kind: "not_mentioned", mentionedBy: ["da~1", "da~2"] });
    expect(dental.section).toBe("in_some");
  });

  it("a value the read-back gate lowered stays lowered, and the row's markers are dropped", () => {
    const lowered = { ...DOC_B, facts: [{ ...DOC_B.facts[0], state: "couldnt_confirm" as const, value: null }] };
    const view = toCompareView(
      answer([
        row("row-ded", {
          markers: ["differs", "different_basis"],
          cells: { p1: cell("p1", { id: "a1" }), p2: cell("p2", { id: "a2" }), p3: cell("p3", { id: "b1" }) },
        }),
      ]),
      bound(),
      [DOC_A, lowered],
    );
    expect(view.rows[0].cells.db).toEqual({ kind: "fact", fact: lowered.facts[0] });
    expect(view.rows[0].markers).toEqual([]);
  });

  it("a verified cell the session can't show is couldn't confirm on its page - never the engine's value", () => {
    const view = toCompareView(
      answer([
        row("row-ded", {
          markers: ["differs"],
          cells: {
            p1: cell("p1", { id: "a1" }),
            p2: cell("p2", { id: "a2" }),
            p3: cell("p3", { id: "edited", evidence: [{ document_sha256: SHA_B, page: 2 } as never] }),
          },
        }),
      ]),
      bound(),
      [DOC_A, DOC_B],
    );
    expect(view.rows[0].cells.db).toEqual({ kind: "check", page: 2 });
    expect(view.rows[0].markers).toEqual([]);
  });

  it("refuses an answer about other plans, a missing cell, a page outside the document, a section its cells contradict", () => {
    const ok = () => ({ p1: cell("p1", { id: "a1" }), p2: cell("p2", { id: "a2" }), p3: cell("p3", { id: "b1" }) });
    const refused = (c: Comparison) => expect(() => toCompareView(c, bound(), [DOC_A, DOC_B])).toThrow(CompareRefused);
    refused({ plan_ids: ["p1", "p2"], rows: [] });
    refused(answer([row("r", { cells: { p1: cell("p1", { id: "a1" }), p2: cell("p2", { id: "a2" }) } })]));
    refused(answer([row("r", { cells: { ...ok(), p3: cell("p3", { id: "cc", state: "couldnt_confirm", check_page: 9 }) } })]));
    refused(answer([row("r", { section: "only_one", cells: ok() })]));
    refused(answer([row("r", { group: "urgent" as never, cells: ok() })]));
  });
});

/* ------------------------------------------------------------------ the screen */

const VIEW: CompareView = {
  planIds: ["da~1", "db"],
  rows: [
    {
      key: "row-ded",
      label: "Deductible",
      categoryKey: "ded",
      explain: "What you pay first.",
      group: "must_know",
      section: "in_all",
      markers: [],
      cells: { "da~1": { kind: "fact", fact: DOC_A.facts[0] }, db: { kind: "fact", fact: DOC_B.facts[0] } },
    },
    {
      key: "row-dental",
      label: "Dental care",
      categoryKey: null,
      explain: "",
      group: "good_to_know",
      section: "in_some",
      markers: ["different_basis"],
      cells: { "da~1": { kind: "check", page: 3 }, db: { kind: "not_mentioned", mentionedBy: ["da~1"] } },
    },
    {
      key: "row-claims",
      label: "How to file a claim",
      categoryKey: null,
      explain: "",
      group: "admin",
      section: "only_one",
      markers: [],
      cells: { "da~1": { kind: "check", page: 1 }, db: { kind: "not_mentioned", mentionedBy: ["da~1"] } },
    },
  ],
};

function render(compare: CompareState | undefined, cut: 1 | 2 | 3 = 3, ids = ["da~1", "db"]) {
  const M = demoModel(bundleFromEngine([DOC_A, DOC_B]));
  const value = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
  const html = renderToStaticMarkup(
    createElement(
      DemoContext.Provider,
      { value },
      createElement(ResultsMain, {
        ids,
        needs: initialNeeds(),
        cut,
        swipe: false,
        animateGauges: false,
        filterRef: createRef<HTMLDivElement>(),
        onShowEverything: () => undefined,
        onMove: () => undefined,
        onOpenSidebar: () => undefined,
        liveDrafts: true,
        compare,
      }),
    ),
  );
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  return { html, text };
}
const ready = (): CompareState => ({ status: "ready", M: demoModel(bundleFromComparison([DOC_A, DOC_B], VIEW)) });
const percents = (html: string) => [...html.matchAll(/aria-label="(\d+) percent match"/g)].map((m) => m[1]);

describe("results screen on the engine's comparison", () => {
  it("sections, groups and markers are the engine's", () => {
    const { text } = render(ready());
    expect(text).toContain("In all your plans 1 benefits every selected plan states");
    expect(text).toContain("In some of your plans 1 benefits");
    expect(text).toContain("Only in one plan 1 benefit");
    expect(text).toMatch(/Dental care .*Different basis/);
    expect(text).not.toContain("Differs"); // the engine marked no row "differs": none shown
    expect(text).toContain("Good to know Dental care");
  });

  it("couldn't confirm always shows its page; not mentioned only where the engine said so", () => {
    const { text } = render(ready());
    expect(text).toContain("Couldn't confirm Check page 3");
    // the dental row's cell for the other plan; the claims row is only-one (one card, no
    // cell for the plan that doesn't mention it)
    expect(text.match(/Not mentioned This document doesn/g)?.length).toBe(1);
  });

  it("counts per plan come from the engine's sections", () => {
    const { text } = render(ready());
    expect(text).toContain("Made up a Gold : 3 benefits found, 1 in all plans, 1 in some, 1 only here");
    expect(text).toContain("Made up b Plan : 1 benefits found, 1 in all plans, 0 in some, 0 only here");
  });

  it("admin rows show only with Everything, and the filter says so; the score never changes", () => {
    const all = render(ready(), 3);
    const mustKnow = render(ready(), 1);
    expect(all.text).toContain("How to file a claim");
    expect(mustKnow.text).not.toContain("How to file a claim");
    expect(mustKnow.text).toContain("Hidden: 0 important, 1 good to know and 1 admin");
    expect(percents(all.html)).toEqual(percents(mustKnow.html));
    // the score stays on the verified facts (D-065), not on the comparison
    expect(percents(all.html)).toEqual(percents(render(undefined, 3).html));
  });

  it("while the engine compares: no grouping, a status line", () => {
    const { html, text } = render({ status: "loading" });
    expect(text).toContain("Comparing your plans");
    expect(html).toContain('role="status"');
    expect(text).not.toContain("In all your plans");
    expect(text).not.toMatch(/in all plans, \d+ in some/);
  });

  it("when the engine can't compare: says so, no sections, each plan's own values with pages", () => {
    const { text } = render({ status: "unavailable" });
    expect(text).toContain("We couldn't compare these plans right now.");
    for (const h of ["In all your plans", "In some of your plans", "Only in one plan", "Differs", "Different basis"])
      expect(text).not.toContain(h);
    expect(text).not.toMatch(/in all plans, \d+ in some/);
    expect(text).toContain("$250 per Policy Year");
    expect(text).toContain("$300 per year");
  });

  it("the web never groups engine rows itself: ROWS decide even against the cell count", () => {
    const B = bundleFromComparison([DOC_A, DOC_B], {
      ...VIEW,
      rows: [{ ...VIEW.rows[0], section: "in_some", markers: ["differs"] }],
    });
    const M = demoModel(B);
    expect(M.sections(["da~1", "db"], 3)).toEqual({ all: [], some: ["row-ded"], one: [] });
    expect(M.rowMarks("row-ded", ["da~1", "db"])).toEqual({ differentBasis: false, differs: true });
  });
});

/* ------------------------------------------------------------------ POST /api/compare */

const created: string[] = [];
afterEach(async () => {
  vi.mocked(postToEngine).mockReset();
  vi.unstubAllEnvs();
  for (const id of created.splice(0)) {
    deleteSession(id);
    await deleteComparisonResult(id).catch(() => undefined);
  }
});

async function seed(extractions: Record<string, Extraction> | null = EXTRACTIONS, engineDocs: V2Document[] = [DOC_A, DOC_B]) {
  const docs: SessionDocument[] = [
    { documentId: "da", filename: DOC_A.filename, pageCount: 3, pages: PAGES_A, sha256: SHA_A },
    { documentId: "db", filename: DOC_B.filename, pageCount: 2, pages: PAGES_B, sha256: SHA_B },
  ];
  const { session, capability } = createSession(docs, {});
  created.push(session.sessionId);
  await saveComparisonResult({
    sessionId: session.sessionId,
    documentFingerprint: documentFingerprint(docs),
    payload: {
      schemaVersion: "v1",
      factListVersion: "engine-v2",
      documents: [],
      rows: [],
      userContext: {},
      engine: { documents: engineDocs, ...(extractions ? { extractions } : {}) },
    },
  });
  return { sessionId: session.sessionId, capability };
}
const post = (sessionId: string, capability: string | null, planIds: unknown) =>
  POST(
    new NextRequest("http://localhost/api/compare", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(capability ? { cookie: `${SESSION_CAPABILITY_COOKIE}=${capability}` } : {}),
      },
      body: JSON.stringify({ sessionId, planIds }),
    }),
  );
const reply = (status: number, body: unknown) => ({ status, json: async () => body });
const engineOn = () => {
  vi.stubEnv("ENGINE_URL", "http://engine:8000/");
  vi.stubEnv("ENGINE_SERVICE_TOKEN", "made-up-token");
};

describe("POST /api/compare", () => {
  it("asks the engine with the service token, the saved extractions and the session's page text", async () => {
    engineOn();
    const { sessionId, capability } = await seed();
    vi.mocked(postToEngine).mockResolvedValueOnce(
      reply(200, {
        plan_ids: ["p1", "p2"],
        rows: [row("row-ded", { cells: { p1: cell("p1", { id: "a1" }), p2: cell("p2", { id: "b1" }) } })],
      }),
    );
    const res = await post(sessionId, capability, ["da~1", "db"]);
    expect(res.status).toBe(200);
    const [url, init] = vi.mocked(postToEngine).mock.calls[0];
    expect(url).toBe("http://engine:8000/v1/compare");
    expect(init.headers.authorization).toBe("Bearer made-up-token");
    const sent = JSON.parse(new TextDecoder().decode(init.body));
    expect(sent.plans).toEqual([
      { plan_id: "p1", document_sha256: SHA_A, level_id: "lvl-g" },
      { plan_id: "p2", document_sha256: SHA_B, level_id: null },
    ]);
    expect(sent.documents.map((d: { pages: string[] }) => d.pages)).toEqual([PAGES_A, PAGES_B]);
    const body = await res.json();
    expect(body.comparison.rows[0].cells["da~1"].fact.quote).toBe("$250 per Policy Year");
    expect(JSON.stringify(body)).not.toContain("made-up-token");
    expect(JSON.stringify(body)).not.toContain("Dental care page"); // never page text
  });

  it("a saved fact edited after the read is lowered by the read-back gate, never shown as the engine's value", async () => {
    engineOn();
    const edited = { ...DOC_B, facts: [{ ...DOC_B.facts[0], quote: "$30 per year", value: value("30") }] };
    const { sessionId, capability } = await seed(EXTRACTIONS, [DOC_A, edited]);
    vi.mocked(postToEngine).mockResolvedValueOnce(
      reply(200, {
        plan_ids: ["p1", "p2"],
        rows: [row("row-ded", { markers: ["differs"], cells: { p1: cell("p1", { id: "a1" }), p2: cell("p2", { id: "b1" }) } })],
      }),
    );
    const body = await (await post(sessionId, capability, ["da~1", "db"])).json();
    const shown = body.comparison.rows[0];
    expect(shown.cells.db.fact).toMatchObject({ id: "b1", state: "couldnt_confirm", value: null, quote: "" });
    expect(shown.markers).toEqual([]);
  });

  it("needs the session's capability before anything", async () => {
    engineOn();
    const { sessionId } = await seed();
    const other = await seed();
    expect([401, 403]).toContain((await post(sessionId, null, ["db"])).status);
    expect([401, 403]).toContain((await post(sessionId, other.capability, ["db"])).status);
    expect(postToEngine).not.toHaveBeenCalled();
  });

  it("fails closed: engine not connected, results without saved extractions, engine refusal, unprovable answer", async () => {
    const { sessionId, capability } = await seed();
    expect((await post(sessionId, capability, ["da~1", "db"])).status).toBe(503); // not configured
    engineOn();
    const old = await seed(null); // saved before this change: no extractions
    expect((await post(old.sessionId, old.capability, ["da~1", "db"])).status).toBe(409);
    vi.mocked(postToEngine).mockResolvedValueOnce(reply(422, { detail: { code: "VALIDATION" } }));
    const refused = await post(sessionId, capability, ["da~1", "db"]);
    expect(refused.status).toBe(503);
    expect((await refused.json()).error.message).toContain("couldn't be compared");
    vi.mocked(postToEngine).mockResolvedValueOnce(reply(200, { plan_ids: ["p1", "p2"], rows: [row("r", { cells: {} })] }));
    expect((await post(sessionId, capability, ["da~1", "db"])).status).toBe(409);
    expect((await post(sessionId, capability, [])).status).toBe(400);
  });

  it("a sleeping engine is started and the answer is 'waking', not an error; a refused start says so", async () => {
    engineOn();
    vi.stubEnv("AWS_ROLE_ARN", "arn:aws:iam::111122223333:role/insurance-app-web");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server: EngineServer = { id: "i-made-up", phase: "stopped", launchedAt: Date.now() - 90 * 60_000 };
    const start = vi.fn(async () => true);
    const find = vi.fn(async () => server);
    setEngineServerControl({ find, start });
    try {
      const { sessionId, capability } = await seed();
      // the session check comes first: nobody else can wake it from here
      expect([401, 403]).toContain((await post(sessionId, null, ["da~1", "db"])).status);
      expect((await post(sessionId, capability, ["zz"])).status).toBe(409);
      expect(find).not.toHaveBeenCalled();

      const waking = await post(sessionId, capability, ["da~1", "db"]);
      expect(waking.status).toBe(202);
      expect(await waking.json()).toEqual({ state: "waking" });
      expect(start).toHaveBeenCalledTimes(1);

      server.launchedAt -= 60_000; // another sleep: each is started once
      start.mockRejectedValueOnce(new Error("refused i-made-up"));
      const refused = await post(sessionId, capability, ["da~1", "db"]);
      expect(refused.status).toBe(503);
      const body = await refused.json();
      expect(body.state).toBe("unavailable");
      expect(JSON.stringify(body)).not.toContain("i-made-up");
      expect(postToEngine).not.toHaveBeenCalled();
    } finally {
      setEngineServerControl(undefined);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
