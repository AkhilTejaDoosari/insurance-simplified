import { expect, test, type Page } from "@playwright/test";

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

async function toResults(page: Page) {
  await page.route("**/api/upload", (r) =>
    r.fulfill({
      status: 201,
      json: { sessionId: "s1", documents: DOCS.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) },
    }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: DOCS } } }));
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page
    .getByLabel("Choose plan PDFs")
    .setInputFiles(DOCS.map((d) => ({ name: d.filename, mimeType: "application/pdf", buffer: STUB_PDF })));
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByRole("heading", { name: "In all your plans" })).toBeVisible();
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
