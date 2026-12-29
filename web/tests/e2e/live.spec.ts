import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** /: the V2 screens on the user's own uploaded documents. Upload and extract are mocked
 *  here (deterministic, no storage, no model); the real run with documents is a separate,
 *  owner-run measurement. */

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself before the plan starts paying its share." },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "The out-of-pocket maximum." },
  { key: "er", name: "ER visit", tier: 1, order: 3, explain: "Emergency room care." },
  { key: "coins", name: "Coinsurance", tier: 1, order: 4, explain: "You split each bill." },
];
const f = (id: string, label: string, quote: string, page: number, categoryKey: string | null, column = "") => ({
  id,
  label,
  column,
  state: "couldnt_confirm",
  quote,
  page,
  categoryKey,
  value: null,
});
const DOCS = [
  {
    documentId: "d1",
    filename: "alpha-student-plan.pdf",
    pages: 3,
    facts: [
      f("a1", "Deductible", "$250 per Policy Year", 1, "ded"),
      f("a2", "Coinsurance", "80% after Deductible", 1, "coins"),
      f("a3", "Emergency Room", "$150 copay per visit", 2, "er"),
      f("a4", "Surgeon's benefit", "$1,000 per surgery", 2, null),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: { oop: null },
  },
  {
    documentId: "d2",
    filename: "beta-travel-plan.pdf",
    pages: 2,
    facts: [
      f("b1", "Deductible", "$100 per Period of Coverage", 1, "ded"),
      f("b2", "Emergency Room", "100% after Deductible", 1, "er"),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: { coins: 2, oop: null },
  },
];
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

async function mock(page: Page, extract: { status: number; body: unknown }, cloudUploads = true, docs: unknown[] = DOCS) {
  const bodies: unknown[] = [];
  // the deployment offers AI checks for uploads (GET /api/upload-options; owner 2026-12-04)
  await page.route("**/api/upload-options", (r) => r.fulfill({ status: 200, json: { cloudUploads } }));
  await mockCompare(page, docs as typeof DOCS); // the engine's comparison (POST /api/compare, D-070)
  await page.route("**/api/upload", (r) =>
    r.fulfill({
      status: 201,
      json: { sessionId: "s1", documents: DOCS.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) },
    }),
  );
  await page.route("**/api/extract", async (r) => {
    bodies.push(r.request().postDataJSON());
    await r.fulfill({ status: extract.status, json: extract.body });
  });
  return bodies;
}

async function upload(page: Page, consent: boolean) {
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles([
    { name: "alpha-student-plan.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "beta-travel-plan.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
  ]);
  await expect(page.getByText("This isn't a PDF, so it was not added.")).toBeVisible();
  if (consent) await page.getByLabel(/Let Claude read the pages/).check();
  await page.getByRole("button", { name: "Read my documents" }).click();
}

test.use({ viewport: { width: 1440, height: 900 } });

test("uploaded plans line up on the same rows, in their own words", async ({ page }) => {
  const bodies = await mock(page, { status: 200, body: { engine: { documents: DOCS } } });
  await upload(page, true);
  await page.getByRole("button", { name: "See results" }).click();
  expect(bodies).toEqual([{ sessionId: "s1", cloudConsent: true }]);
  await expect(page.getByText("Demo data")).toHaveCount(0);

  const all = page.locator("table").first();
  for (const row of ["Deductible", "ER visit"]) await expect(all.getByRole("rowheader", { name: new RegExp(row) })).toBeVisible();
  await expect(all.getByText("$250 per Policy Year")).toBeVisible();
  await expect(all.getByText("$100 per Period of Coverage")).toBeVisible();
  await expect(all.getByText("Check page 1").first()).toBeVisible(); // nothing verified: no value shown
  // Coinsurance: stated by one, printed but unsettled in the other -> couldn't confirm, page 2
  await expect(page.getByRole("rowheader", { name: /Coinsurance/ })).toBeVisible();
  await expect(page.getByText("Check page 2").first()).toBeVisible();
  await expect(page.getByText("Not covered")).toHaveCount(0);
  // the unmapped benefit stays in the document's words: "good to know" (scope.md), so the
  // default filter counts it as hidden until the user shows everything
  await expect(page.locator("#filterbar")).toContainText("Hidden: 1 good to know");
  await page.getByRole("button", { name: "Show everything" }).click();
  await expect(page.getByRole("heading", { name: "Only in one plan" })).toBeVisible();
  await expect(page.getByText("Surgeon's benefit")).toBeVisible();

  await page.getByRole("button", { name: "Page 2" }).first().click();
  await expect(page.getByRole("dialog").locator("iframe")).toHaveAttribute(
    "src",
    /^\/api\/document\/s1\/d\d\/[a-z-]+\.pdf#page=\d$/,
  );
});

// WP6: a document that prints plan levels as table columns (made-up words); the engine
// bound each value to its level's column, or to a person column
const amount = (n: string, basis: string) => ({
  kind: "amount", number: n, currency: "USD", text: null, basis, year_kind: basis === "per_year" ? "policy" : null, counts_toward_deductible: null,
});
const v = (id: string, label: string, quote: string, categoryKey: string | null, n: string, basis: string, more: object) => ({
  ...f(id, label, quote, 1, categoryKey), state: "verified", value: amount(n, basis), plain: "", ...more,
});
const LEVELS_DOC = {
  documentId: "d3",
  filename: "gamma-student-plan.pdf",
  pages: 2,
  levels: ["Basic", "Premium Plan"],
  facts: [
    v("c1", "Deductible", "$100 per Policy Year", "ded", "100", "per_year", { planLevel: "Basic" }),
    v("c2", "Deductible", "$25 per Policy Year", "ded", "25", "per_year", { planLevel: "Premium Plan" }),
    f("c3", "Coinsurance", "80% after Deductible", 1, "coins"), // shared by both levels
    v("c4", "Clinic Pass", "$10 per visit", null, "10", "per_visit", { planLevel: "Basic", person: "Kid" }),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
};

test("a document's plan levels are plans of their own, each value under its level", async ({ page }) => {
  await page.route("**/api/upload", (r) =>
    r.fulfill({ status: 201, json: { sessionId: "s1", documents: [{ documentId: "d3", filename: LEVELS_DOC.filename, pageCount: 2 }] } }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: [LEVELS_DOC] } } }));
  await mockCompare(page, [LEVELS_DOC]);
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles([{ name: LEVELS_DOC.filename, mimeType: "application/pdf", buffer: PDF }]);
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  const all = page.locator("table").first();
  await expect(all.getByRole("columnheader", { name: /Basic/ })).toBeVisible();
  await expect(all.getByRole("columnheader", { name: /Premium Plan/ })).toBeVisible();
  const deductible = all.getByRole("row", { name: /^Deductible/ });
  await expect(deductible).toContainText("$100 per year");
  await expect(deductible).toContainText("$25 per year");
  await page.getByRole("button", { name: "Show everything" }).click();
  await expect(page.getByText("Clinic Pass (Kid)")).toBeVisible(); // the person column, as printed
  if (process.env.WP6_SHOTS) {
    await page.screenshot({ path: `${process.env.WP6_SHOTS}/levels-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${process.env.WP6_SHOTS}/levels-mobile.png`, fullPage: true });
  }
});

test("consent is sent only when the user ticks it", async ({ page }) => {
  const bodies = await mock(page, { status: 200, body: { engine: { documents: DOCS } } });
  await upload(page, false);
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible();
  expect(bodies).toEqual([{ sessionId: "s1", cloudConsent: false }]);
});

// Owner order 2026-12-04 (live demo): with no AI provider configured for uploads the
// consent checkbox is not shown, and a hidden checkbox never sends consent.
const CONSENT = /Let Claude read the pages/;
async function pickFiles(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles([
    { name: "alpha-student-plan.pdf", mimeType: "application/pdf", buffer: PDF },
    { name: "beta-travel-plan.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  await expect(page.getByText("alpha-student-plan.pdf")).toBeVisible();
}
async function shoot(page: Page, name: string) {
  const dir = process.env.B8_SHOTS;
  if (!dir) return;
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.screenshot({ path: `${dir}/${name}-desktop-1366.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${dir}/${name}-phone-390.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("no AI provider for uploads: no consent checkbox, and no consent is sent", async ({ page }) => {
  const bodies = await mock(page, { status: 200, body: { engine: { documents: DOCS } } }, false);
  const options = page.waitForResponse("**/api/upload-options");
  await pickFiles(page);
  await options;
  await expect(page.getByLabel(CONSENT)).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await shoot(page, "upload-no-ai-provider");
  await page.getByRole("button", { name: "Read my documents" }).click();
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible();
  expect(bodies).toEqual([{ sessionId: "s1", cloudConsent: false }]);
});

test("an AI provider for uploads: the consent checkbox is shown with its words unchanged", async ({ page }) => {
  await mock(page, { status: 200, body: { engine: { documents: DOCS } } }, true);
  await pickFiles(page);
  const box = page.getByLabel(CONSENT);
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(page.locator("label").filter({ has: box })).toContainText(
    "Let Claude read the pages our own readers can't settle, and let AI double-check the values",
  );
  await shoot(page, "upload-ai-provider");
});

// Owner order 2026-12-05 (D, upload honesty): one plain line on an upload's results when no AI
// provider reads uploads here; hidden automatically when one is configured.
const NO_AI_NOTE =
  "Demo: your upload is read without AI checks, so values show as Couldn't confirm with the page to check. Try the sample to see verified results.";

for (const cloudUploads of [false, true]) {
  test(`upload results ${cloudUploads ? "hide" : "show"} the no-AI note when a provider is ${cloudUploads ? "" : "not "}configured`, async ({ page }) => {
    await mock(page, { status: 200, body: { engine: { documents: DOCS } } }, cloudUploads);
    await pickFiles(page);
    await page.getByRole("button", { name: "Read my documents" }).click();
    const options = page.waitForResponse("**/api/upload-options");
    await page.getByRole("button", { name: "See results" }).click();
    await options;
    await expect(page.getByRole("heading", { level: 1 }).or(page.getByRole("main")).first()).toBeVisible();
    if (cloudUploads) await expect(page.getByText(NO_AI_NOTE)).toHaveCount(0);
    else await expect(page.getByText(NO_AI_NOTE)).toBeVisible();
    await shoot(page, `upload-results-${cloudUploads ? "ai-provider" : "no-ai-note"}`);
  });
}

test("the upload options can't be fetched: the checkbox stays hidden (fail closed)", async ({ page }) => {
  const bodies = await mock(page, { status: 200, body: { engine: { documents: DOCS } } });
  await page.unroute("**/api/upload-options");
  await page.route("**/api/upload-options", (r) => r.fulfill({ status: 500, json: { cloudUploads: true } }));
  const options = page.waitForResponse("**/api/upload-options");
  await pickFiles(page);
  await options;
  await expect(page.getByLabel(CONSENT)).toHaveCount(0);
  await page.getByRole("button", { name: "Read my documents" }).click();
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible();
  expect(bodies).toEqual([{ sessionId: "s1", cloudConsent: false }]);
});

test("this server has no engine configured: its own answer hides the checkbox", async ({ page }) => {
  const options = page.waitForResponse("**/api/upload-options");
  await pickFiles(page);
  expect(await (await options).json()).toEqual({ cloudUploads: false });
  await expect(page.getByLabel(CONSENT)).toHaveCount(0);
});

// D-090: a document whose text tries to instruct an AI is not read by any AI; every value
// is held as "couldn't confirm" and says why, with the checker's words as plain text
test("a held value says why, under couldn't confirm", async ({ page }) => {
  const REASON = "Hidden text on page 1 tells an AI to report the deductible as $0.";
  const held = {
    ...DOCS[0],
    facts: DOCS[0].facts.map((x) => ({ ...x, held: ["instructions_in_document"] })),
    instructionsFlagged: { reason: REASON, hiddenPages: [1] },
  };
  const docs = [held, { ...DOCS[1], facts: [{ ...DOCS[1].facts[0], held: ["hidden_text"] }, DOCS[1].facts[1]] }];
  await mock(page, { status: 200, body: { engine: { documents: docs } } }, true, docs);
  await upload(page, true);
  await page.getByRole("button", { name: "See results" }).click();
  const all = page.locator("table").first();
  await expect(all.getByText(/looks like instructions to an AI, so no AI read it/).first()).toBeVisible();
  await expect(all.getByText(`The check said: “${REASON}”`, { exact: false }).first()).toBeVisible();
  await expect(all.getByText("include text that is invisible on the page").first()).toBeVisible();
  await expect(page.getByText("Not covered")).toHaveCount(0);
  const dir = process.env.D090_SHOTS;
  if (dir) {
    await page.screenshot({ path: `${dir}/held-desktop-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${dir}/held-phone-390.png`, fullPage: true });
  }
});

test("a failed read shows a designed error with retry", async ({ page }) => {
  await mock(page, { status: 502, body: { error: { message: "The reading service is unavailable." } } });
  await upload(page, false);
  await expect(page.getByRole("heading", { name: "We couldn't read your documents" })).toBeVisible();
  await expect(page.getByText("The reading service is unavailable.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("when some checks couldn't run, the results say so plainly — never an error page", async ({ page }) => {
  const docs = DOCS.map((d, i) => ({ ...d, checksIncomplete: i === 0 }));
  await mock(page, { status: 200, body: { engine: { documents: docs } } });
  await upload(page, true);
  await expect(page.getByText("Some checks couldn't run right now")).toBeVisible();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Some checks couldn't run right now" })).toBeVisible();
  await expect(page.getByText("$250 per Policy Year")).toBeVisible(); // what was read is still shown
  await expect(page.getByRole("heading", { name: "We couldn't read your documents" })).toHaveCount(0);
});

test("Report a wrong value: sends which fact and the state shown, never the value, and says thanks", async ({ page }) => {
  await mock(page, { status: 200, body: { engine: { documents: DOCS } } });
  const reports: unknown[] = [];
  await page.route("**/api/reports/s1", async (r) => {
    reports.push(r.request().postDataJSON());
    await r.fulfill({ status: 204 });
  });
  await upload(page, false);
  await page.getByRole("button", { name: "See results" }).click();
  const first = page.getByRole("button", { name: "Report a wrong value" }).first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.getByRole("status").filter({ hasText: "Reported. Thank you." })).toBeVisible();
  expect(reports).toHaveLength(1);
  const sent = reports[0] as { factKey: string; state: string };
  expect(Object.keys(sent).sort()).toEqual(["factKey", "state"]);
  expect(sent.factKey).toMatch(/^d[12](~\d+)?\|[A-Za-z0-9_.:~-]+$/);
  expect(["verified", "not_covered", "couldnt_confirm", "conflicting"]).toContain(sent.state);
  expect(JSON.stringify(sent)).not.toContain("$");
});

test("without a refusal there is no notice", async ({ page }) => {
  await mock(page, { status: 200, body: { engine: { documents: DOCS.map((d) => ({ ...d, checksIncomplete: false })) } } });
  await upload(page, true);
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByText("$250 per Policy Year")).toBeVisible();
  await expect(page.getByText("Some checks couldn't run right now")).toHaveCount(0);
});

test("a read that hits the time limit says so clearly", async ({ page }) => {
  const message =
    "Reading took longer than 15 minutes, so it was stopped. Nothing was saved. Please try again, or read fewer or shorter documents at a time.";
  await mock(page, { status: 504, body: { error: { code: "DEPENDENCY_UNAVAILABLE", message, retryable: true } } });
  await upload(page, true);
  await expect(page.getByRole("heading", { name: "We couldn't read your documents" })).toBeVisible();
  await expect(page.getByText(message)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

const job = (documentId: string, filename: string, status: string, cancelRequested = false) => ({
  documentId,
  filename,
  status,
  attempts: 1,
  cancelRequested,
  errorCode: null,
});

test("background reads: each document's stage, then the results; a reload mid-read picks it up", async ({ page }) => {
  await mock(page, {
    status: 202,
    body: { sessionId: "s1", jobs: DOCS.map((d) => job(d.documentId, d.filename, "uploaded")) },
  });
  let polls = 0;
  await page.route("**/api/jobs/s1", (r) => {
    polls++;
    if (polls < 3)
      return r.fulfill({
        json: {
          sessionId: "s1",
          done: false,
          jobs: [job("d1", DOCS[0].filename, "extracting"), job("d2", DOCS[1].filename, "parsing")],
        },
      });
    return r.fulfill({
      json: {
        sessionId: "s1",
        done: true,
        jobs: DOCS.map((d) => job(d.documentId, d.filename, "completed")),
        engine: { documents: DOCS },
      },
    });
  });
  await page.route("**/api/results/s1", (r) => r.fulfill({ status: 404, json: { error: { message: "No saved results" } } }));
  await upload(page, true);
  await expect(page.getByRole("progressbar", { name: /alpha-student-plan\.pdf progress/ })).toHaveAttribute(
    "aria-valuetext",
    "Finding values",
  );
  await expect(page.getByRole("button", { name: "Cancel reading" })).toBeVisible();
  await page.reload(); // mid-read: the reading screen comes back from the jobs
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByText("$250 per Policy Year")).toBeVisible();
});

test("background reads can be cancelled", async ({ page }) => {
  await mock(page, {
    status: 202,
    body: { sessionId: "s1", jobs: DOCS.map((d) => job(d.documentId, d.filename, "uploaded")) },
  });
  let cancelled = false;
  await page.route("**/api/jobs/s1/cancel", (r) => {
    cancelled = true;
    return r.fulfill({ json: { sessionId: "s1", jobs: DOCS.map((d) => job(d.documentId, d.filename, "parsing", true)) } });
  });
  await page.route("**/api/jobs/s1", (r) =>
    r.fulfill({
      json: cancelled
        ? { sessionId: "s1", done: true, jobs: DOCS.map((d) => job(d.documentId, d.filename, "cancelled")), engine: { documents: [] } }
        : { sessionId: "s1", done: false, jobs: DOCS.map((d) => job(d.documentId, d.filename, "parsing")) },
    }),
  );
  await upload(page, false);
  await page.getByRole("button", { name: "Cancel reading" }).click();
  await expect(page.getByText("Reading was cancelled. Choose files to start again.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Choose other files" })).toBeVisible();
});

test("/classic is no longer routed", async ({ page }) => {
  const res = await page.goto("/classic");
  expect(res?.status()).toBe(404);
});

test("a reload shows the saved results again", async ({ page }) => {
  await mock(page, { status: 200, body: { engine: { documents: DOCS } } });
  let saved = 0;
  await page.route("**/api/results/s1", (r) => {
    saved++;
    return r.fulfill({ status: 200, json: { sessionId: "s1", documents: [], engine: { documents: DOCS } } });
  });
  await upload(page, true);
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByText("$250 per Policy Year")).toBeVisible();
  await page.reload();
  await expect(page.getByText("$250 per Policy Year")).toBeVisible();
  expect(saved).toBe(1);
  await expect(page.getByRole("heading", { name: "Compare or understand your plans" })).toHaveCount(0);
});

test("saved results and documents need this session's capability", async ({ page, browser }) => {
  // the real upload route (no mock): it sets this browser's HttpOnly capability cookie
  const up = await page.request.post("/api/upload", {
    multipart: {
      documents: { name: "plan-a.pdf", mimeType: "application/pdf", buffer: readFileSync("tests/fixtures/plan-a.pdf") },
    },
  });
  expect(up.status()).toBe(201);
  const { sessionId, documents } = (await up.json()) as { sessionId: string; documents: { documentId: string }[] };
  const doc = `/api/document/${sessionId}/${documents[0].documentId}/plan-a.pdf`;

  const stranger = await browser.newContext();
  expect((await stranger.request.get(`/api/results/${sessionId}`)).status()).toBe(401);
  expect((await stranger.request.get(doc)).status()).toBe(401);
  await stranger.close();

  // the owner is authorized: no results saved yet (404), the document opens
  expect((await page.request.get(`/api/results/${sessionId}`)).status()).toBe(404);
  expect((await page.request.get(doc)).status()).toBe(200);
});

test("a second upload in the same tab reads and shows its results, never an error page", async ({ page }) => {
  await mock(page, { status: 200, body: { engine: { documents: DOCS } } });
  await upload(page, false);
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByText("$250 per Policy Year")).toBeVisible();
  await page.getByRole("button", { name: "Insurance Simplified home" }).click();
  await page.getByRole("button", { name: "Compare my documents" }).click();
  // the files of the first reading are still chosen, and the screen says they are read again
  await expect(page.getByText("will be read again")).toBeVisible();
  // the second read is slow, so the screen shown while the first results are gone is seen too
  let answer = () => {};
  const held = new Promise<void>((r) => (answer = r));
  await page.route("**/api/extract", async (r) => {
    await held;
    await r.fulfill({ status: 200, json: { engine: { documents: [{ ...DOCS[1], documentId: "d9", filename: "gamma-plan.pdf" }] } } });
  });
  await page.getByRole("button", { name: "Read my documents" }).click();
  await expect(page.getByRole("heading", { name: "Reading your documents" })).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  answer();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByText("$100 per Period of Coverage")).toBeVisible();
  await expect(page.getByText("$250 per Policy Year")).toHaveCount(0);
});
