import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** P7b (PROGRESS.md): engine-fed results on "/" — family name over its level columns,
 *  document kind and notices, the Show filter never changing the match score. Upload and
 *  extract are mocked with invented plans; no real insurance PDF, no model, no storage. */

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself first." },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "The out-of-pocket maximum." },
  { key: "evac", name: "Evacuation", tier: 3, order: 1, explain: "Transport to a hospital that can treat you." },
];
const amount = (n: string, basis: string) => ({
  kind: "amount", number: n, currency: "USD", text: null, basis, year_kind: null, counts_toward_deductible: null,
});
const verified = (id: string, label: string, quote: string, categoryKey: string, n: string, basis: string, planLevel?: string) => ({
  id, label, column: "", state: "verified", quote, page: 2, categoryKey, value: amount(n, basis), ...(planLevel ? { planLevel } : {}),
});

/** Two invented documents: one with two printed levels and a printed name, one with no
 *  printed name, a certificate kind and an image page. */
const DOCS = [
  {
    documentId: "d1",
    filename: "made-up-student-care.pdf",
    pages: 4,
    levels: ["Gold", "Silver"],
    family: { name: "Made-Up Student Care", fromDocument: true, page: 1 },
    kind: "international_student_plan",
    scanned: false,
    scannedPages: [],
    facts: [
      verified("a", "Deductible", "$250 per Policy Year", "ded", "250", "per_year", "Gold"),
      verified("b", "Deductible", "$250 per Illness", "ded", "250", "per_incident", "Silver"),
      verified("c", "Out-of-Pocket Maximum", "$4,000 per Policy Year", "oop", "4000", "per_year"),
      verified("e", "Medical Evacuation", "up to $100,000", "evac", "100000", "lifetime"),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
  },
  {
    documentId: "d2",
    filename: "member-card.pdf",
    pages: 2,
    family: { name: "Plan in this document", fromDocument: false, page: null },
    kind: "certificate_or_id_card",
    scanned: false,
    scannedPages: [2],
    facts: [verified("f", "Deductible", "$500 per Policy Year", "ded", "500", "per_year")],
    openItems: [],
    categories: CATS,
    categorySearch: {},
  },
];

const STUB_PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
/** The demo's made-up Globe PDF (docs/v2/demo; invented, not an insurance document) and
 *  where its page 3 prints "$250 per Policy Year" in the Gold column, in PDF points from
 *  the top-left (measured with pdf.js on that made-up page) - a fixture for the engine's box. */
const GLOBE_PDF = Buffer.from(
  (JSON.parse(readFileSync(join(__dirname, "../../app/demo/data/demo-pdfs.json"), "utf8")) as Record<string, string>).globe,
  "base64",
);
const GOLD_BOX = { x0: 362, y0: 190.5, x1: 450.2, y1: 200 };

async function toResults(page: Page, docs: typeof DOCS = DOCS, compare: Parameters<typeof mockCompare>[2] = {}) {
  await page.route("**/api/upload", (r) =>
    r.fulfill({
      status: 201,
      json: { sessionId: "s1", documents: docs.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) },
    }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: docs } } }));
  await mockCompare(page, docs, compare); // the engine's comparison (POST /api/compare, D-070)
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page
    .getByLabel("Choose plan PDFs")
    .setInputFiles(DOCS.map((d) => ({ name: d.filename, mimeType: "application/pdf", buffer: STUB_PDF })));
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  if (compare.status?.() === 503) return;
  await expect(page.getByRole("heading", { name: "In all your plans" })).toBeVisible();
}

/** The needs editor starts with nothing chosen (owner 2026-12-04): turn every need on. */
async function setAllNeeds(page: Page) {
  const sidebar = page.getByRole("complementary", { name: "Documents and needs" });
  for (const n of ["Yearly max at most", "ER with no per-visit cap", "Condition I had before covered", "Deductible per year at most", "Evacuation at least"])
    await sidebar.getByRole("checkbox", { name: n }).check();
}

const percents = (page: Page) =>
  page.getByRole("img", { name: /percent match/ }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));

test.describe("P7b results at 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("family name over its levels links to its page; an unprinted name says so", async ({ page }) => {
    await toResults(page);
    const table = page.locator("table").first();
    await expect(table.locator("th[scope=colgroup]").filter({ hasText: "Made-Up Student Care" })).toHaveAttribute("colspan", "2");
    await expect(table.getByRole("button", { name: "Made-Up Student Care: the name as printed on page 1. Open the PDF" })).toBeVisible();
    await expect(table.getByText("Plan in member-card.pdf")).toBeVisible();
    await expect(table.getByText("Name not printed in the document")).toBeVisible();
    // same number on another basis: never merged; a value shared by both levels is
    const row = (name: RegExp) => page.getByRole("row").filter({ has: page.getByRole("rowheader", { name }) });
    await expect(row(/^Deductible/).getByText(/^Same for all 2 levels$/)).toHaveCount(0);
    await expect(row(/^Most you pay in a year/).getByText(/^Same for all 2 levels$/)).toHaveCount(1);
  });

  test("document kind and notices", async ({ page }) => {
    await toResults(page);
    await expect(page.getByText("International student plan").first()).toBeVisible();
    await expect(page.getByText("Certificate / ID card").first()).toBeVisible();
    await expect(page.getByText("This document only covers what it prints — upload the full plan document for the rest.")).toBeVisible();
    await expect(page.getByText("Page 2 is an image and was not read.")).toBeVisible();
  });

  test("the Show filter changes the list, never the match score", async ({ page }) => {
    await toResults(page);
    // no match score until the user sets needs (owner 2026-12-04)
    await expect(page.getByText("Set what matters to you to see a match score.")).toBeVisible();
    await expect(page.getByRole("img", { name: /percent match/ })).toHaveCount(0);
    await setAllNeeds(page);
    await expect(page.getByRole("img", { name: /percent match/ }).first()).toBeVisible();
    const before = await percents(page);
    const show = page.getByLabel("Show");
    for (const v of ["1", "3", "2"]) {
      await show.selectOption(v);
      await expect(page.locator("#filterbar")).toContainText("The match score above always uses everything.");
      expect(await percents(page)).toEqual(before);
    }
    await show.selectOption("1");
    await expect(page.locator("#filterbar")).toContainText("Hidden: 0 important and 1 good to know");
  });
});

/* ---------- P7b-2: the engine's comparison and contacts (D-070) ---------- */

/** d2 prints the out-of-pocket wording on page 2 without a value the engine settled. */
const SEARCHED = [DOCS[0], { ...DOCS[1], categorySearch: { oop: 2 } }] as typeof DOCS;
const CONTACTS = [
  { kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purposeLabel: "Call Member Services at 1-800-555-0199.", pages: [3] },
  { kind: "phone", value: "(800) 555-0199", purpose: "claims", purposeLabel: null, pages: [4] },
  { kind: "email", value: "help@made-up-care.example", purpose: "customer_service", purposeLabel: null, pages: [3] },
];
const WITH_CONTACTS = [{ ...DOCS[0], contacts: CONTACTS }, { ...DOCS[1], contacts: [] }] as unknown as typeof DOCS;
const ADMIN = {
  tier: 4,
  row: {
    key: "row-claims",
    label: "How to file a claim",
    categoryKey: null,
    explain: "",
    cells: { "d1~1": { kind: "check" as const, page: 4 }, "d1~2": { kind: "check" as const, page: 4 }, d2: { kind: "check" as const, page: 2 } },
  },
};
const rowOf = (page: Page, name: RegExp) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name }) }).first();

test.describe("P7b-2 engine comparison at 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("sections, cells and markers are the engine's for exactly the plans on screen", async ({ page }) => {
    const calls: { sessionId: string; planIds: string[] }[] = [];
    await toResults(page, SEARCHED, { calls, markers: { "row-ded": ["differs", "different_basis"] } });
    expect(calls[0]).toEqual({ sessionId: "s1", planIds: ["d1~1", "d1~2", "d2"] });
    const ded = rowOf(page, /^Deductible/);
    await expect(ded.getByText("Different basis")).toBeVisible();
    await expect(ded.getByText("Differs")).toBeVisible();
    // the engine marked nothing else: no marker of the web's own on the other rows
    await expect(page.getByText("Differs")).toHaveCount(1);
    // couldn't confirm always with its page; "not mentioned" never in its place
    const oop = rowOf(page, /^Most you pay in a year/);
    await expect(oop.getByText("Check page 2")).toBeVisible();
    await expect(oop.getByText("Not mentioned")).toHaveCount(0);
    const counts = page.locator("span", { hasText: /^Made-Up Student Care Gold:/ });
    await expect(counts).toHaveText("Made-Up Student Care Gold: 3 benefits found, 2 in all plans, 1 in some, 0 only here");

    // another selection is compared again by the engine
    await page.getByRole("group", { name: "Made-Up Student Care levels" }).getByRole("checkbox", { name: "Silver" }).click();
    await expect.poll(() => calls.at(-1)?.planIds).toEqual(["d1~1", "d2"]);
    await expect(counts).toHaveText("Made-Up Student Care Gold: 3 benefits found, 2 in all plans, 0 in some, 1 only here");
  });

  test("when the engine can't compare: said plainly, never grouped by the web; the score still shows; try again", async ({ page }) => {
    let ok = false;
    await toResults(page, DOCS, { status: () => (ok ? 200 : 503) });
    await expect(page.getByText("We couldn't compare these plans right now.")).toBeVisible();
    for (const h of ["In all your plans", "In some of your plans", "Only in one plan"])
      await expect(page.getByRole("heading", { name: h })).toHaveCount(0);
    await expect(page.getByText("Differs")).toHaveCount(0);
    await expect(page.getByText(/in all plans, \d+ in some/)).toHaveCount(0);
    await setAllNeeds(page);
    await expect(page.getByRole("img", { name: /percent match/ }).first()).toBeVisible();
    await expect(page.getByText("$500 per Policy Year").first()).toBeVisible(); // each plan's own values
    ok = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "In all your plans" })).toBeVisible();
  });

  test("admin rows show only with Everything; the filter names them; the score never changes", async ({ page }) => {
    await toResults(page, DOCS, { extra: [ADMIN] });
    await setAllNeeds(page);
    await expect(page.getByRole("img", { name: /percent match/ }).first()).toBeVisible();
    const before = await percents(page);
    await expect(page.getByText("How to file a claim")).toHaveCount(0);
    await expect(page.locator("#filterbar")).toContainText("Hidden: 1 good to know and 1 admin");
    await page.getByLabel("Show").selectOption("3");
    await expect(page.getByRole("rowheader", { name: "How to file a claim" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Admin" })).toBeVisible();
    expect(await percents(page)).toEqual(before);
  });

  test("contacts card: one line per value, every page opens the PDF there, drafts addressed to the printed email", async ({ page }) => {
    await toResults(page, WITH_CONTACTS);
    const card = page.locator("h3", { hasText: "Made-Up Student Care" }).locator("..");
    await expect(card.getByText("Phone · Customer service, Claims:")).toBeVisible();
    await expect(card.getByText("1-800-555-0199", { exact: true })).toBeVisible();
    await expect(card.getByText("Call Member Services at 1-800-555-0199.")).toBeVisible();
    const ask = card.getByRole("link", { name: /Email my \d+ open question|Write to the insurer/ });
    expect((await ask.getAttribute("href")) ?? "").toMatch(/^mailto:help@made-up-care\.example\?subject=/);
    await card.getByRole("button", { name: "Page 4" }).click();
    await expect(page.getByRole("dialog").locator("iframe")).toHaveAttribute("src", /\/api\/document\/s1\/d1\/[^#]+#page=4$/);
    await page.keyboard.press("Escape");
    const other = page.locator("h3", { hasText: "Plan in member-card.pdf" }).locator("..");
    await expect(other.getByText("We found no contact details printed in this document.")).toBeVisible();
  });

  test("a comparison cell opens the original PDF at its page with the printed words to look for", async ({ page }) => {
    await toResults(page);
    await rowOf(page, /^Deductible/).getByRole("button", { name: "Page 2" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator("iframe")).toHaveAttribute("src", /#page=2$/);
    await expect(dialog.getByText("Look for")).toBeVisible();
    await expect(dialog).toHaveAttribute("data-viewer-mode", "look-for"); // no stored box: the fallback
  });

  test("a fact with the engine's stored box opens its page with those printed words highlighted", async ({ page }) => {
    // the made-up demo PDF stands in for the upload; GOLD_BOX was measured on its page 3
    await page.route("**/api/document/**", (r) => r.fulfill({ status: 200, contentType: "application/pdf", body: GLOBE_PDF }));
    const boxed = [
      { ...DOCS[0], facts: DOCS[0].facts.map((f) => (f.id === "a" ? { ...f, page: 3, box: GOLD_BOX } : f)) },
      DOCS[1],
    ];
    await toResults(page, boxed as typeof DOCS);
    await rowOf(page, /^Deductible/).getByRole("button", { name: "Page 3" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAttribute("data-viewer-mode", "box");
    await expect(dialog.getByTestId("pdf-box-page")).toHaveAttribute("data-box-state", "ready");
    await expect(dialog.getByTestId("evidence-box")).toBeVisible();
    await expect(dialog.getByText("Highlighted on the page")).toBeVisible();
    await expect(dialog.locator("iframe")).toHaveCount(0);
    // the original PDF stays one click away
    await expect(dialog.getByRole("link", { name: "Open in new tab" })).toHaveAttribute("href", /\/api\/document\/s1\/d1\/[^#]+#page=3$/);
  });

  test("a stored box whose PDF can't be drawn falls back to the original PDF with Look for", async ({ page }) => {
    await page.route("**/api/document/**", (r) => r.fulfill({ status: 200, contentType: "application/pdf", body: STUB_PDF }));
    const boxed = [
      { ...DOCS[0], facts: DOCS[0].facts.map((f) => (f.id === "a" ? { ...f, page: 3, box: GOLD_BOX } : f)) },
      DOCS[1],
    ];
    await toResults(page, boxed as typeof DOCS);
    await rowOf(page, /^Deductible/).getByRole("button", { name: "Page 3" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAttribute("data-viewer-mode", "look-for");
    await expect(dialog.locator("iframe")).toHaveAttribute("src", /#page=3$/);
    await expect(dialog.getByText("Look for")).toBeVisible();
    await expect(dialog.getByTestId("evidence-box")).toHaveCount(0);
  });
});
