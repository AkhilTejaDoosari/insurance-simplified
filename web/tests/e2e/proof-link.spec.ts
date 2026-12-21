import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** Owner decision 2026-12-20 (2c, 2d): a confirmed value's link says "See it in the PDF" and
 *  opens the page with the value boxed; one we couldn't confirm says "Check it in the PDF";
 *  student and travel documents say they are experimental. Upload and extract are mocked with
 *  invented plans; the PDF served is the repo's made-up fixture. */

const PLAN_A = readFileSync(join(__dirname, "../fixtures/plan-a.pdf"));
/** Where plan-a.pdf page 1 prints "$250 in-network" (PDF points, top-left origin; measured
 *  with pdf.js on that made-up page) - a fixture for the engine's stored box. */
const DED_BOX = { x0: 142, y0: 48, x1: 222, y1: 61 };
const NOTICE = "Experimental: fewer details are found for this kind of document.";

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself first." },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "The out-of-pocket maximum." },
  { key: "er", name: "ER visit", tier: 1, order: 3, explain: "Emergency room care." },
];
const fact = (id: string, categoryKey: string, label: string, state: string, quote: string, n?: string) => ({
  id, label, column: "", state, quote, page: 1, categoryKey,
  value: n
    ? { kind: "amount", number: n, currency: "USD", text: null, basis: "per_year", year_kind: null, counts_toward_deductible: null }
    : null,
});
const doc = (documentId: string, name: string, kind: string | undefined) => ({
  documentId,
  filename: `${documentId}.pdf`,
  pages: 2,
  family: { name, fromDocument: true, page: 1 },
  ...(kind ? { kind } : {}),
  scanned: false,
  scannedPages: [],
  facts: [
    { ...fact("a", "ded", "Deductible", "verified", "$250 in-network", "250"), box: DED_BOX },
    fact("b", "oop", "Out-of-pocket maximum", "couldnt_confirm", "$3,000 in-network"),
    fact("c", "er", "Emergency care", "not_covered", "Emergency care: not covered"),
  ],
  openItems: [],
  categories: CATS,
  categorySearch: {},
});

async function toResults(page: Page, docs: ReturnType<typeof doc>[]) {
  await page.route("**/api/upload", (r) =>
    r.fulfill({
      status: 201,
      json: { sessionId: "s1", documents: docs.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) },
    }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: docs } } }));
  await page.route("**/api/document/**", (r) => r.fulfill({ status: 200, contentType: "application/pdf", body: PLAN_A }));
  await mockCompare(page, docs);
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page
    .getByLabel("Choose plan PDFs")
    .setInputFiles(docs.map((d) => ({ name: d.filename, mimeType: "application/pdf", buffer: PLAN_A })));
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByRole("rowheader", { name: /^Deductible/ })).toBeVisible();
}
const row = (page: Page, name: RegExp) => page.getByRole("row").filter({ has: page.getByRole("rowheader", { name }) });
const TWO = [doc("alpha", "Alpha Made-Up Plan", "sbc"), doc("beta", "Beta Made-Up Plan", "sbc")];

for (const [tag, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
] as const)
  test.describe(tag, () => {
    test.use({ viewport });

    test("a confirmed value says See it in the PDF, and a click shows it boxed on its page", async ({ page }) => {
      await toResults(page, TWO);
      const link = row(page, /^Deductible/).getByRole("button", { name: "See it in the PDF · Page 1", exact: true });
      await expect(link).toHaveCount(2);
      const size = (await link.first().boundingBox())!;
      expect(size.height).toBeGreaterThanOrEqual(tag === "phone" ? 44 : 40); // a comfortable tap target
      expect(size.height).toBeLessThan(56); // two lines at most: the cell stays compact
      await link.first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toHaveAttribute("data-viewer-mode", "box");
      await expect(dialog.getByTestId("pdf-box-page")).toHaveAttribute("data-box-state", "ready");
      await expect(dialog.getByTestId("evidence-box")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(link.first()).toBeFocused();
    });

    test("not covered is confirmed too; a value we couldn't confirm says Check it in the PDF", async ({ page }) => {
      await toResults(page, TWO);
      await expect(row(page, /^ER visit/).getByRole("button", { name: "See it in the PDF · Page 1" })).toHaveCount(2);
      const held = row(page, /^Most you pay in a year/);
      await expect(held.getByText("Couldn't confirm").first()).toBeVisible();
      await expect(held.getByRole("button", { name: "Check it in the PDF · Page 1", exact: true })).toHaveCount(2);
      await expect(held.getByRole("button", { name: /See it in the PDF/ })).toHaveCount(0);
    });
  });

test("a student document says it is experimental; an SBC beside it doesn't", async ({ page }) => {
  await toResults(page, [doc("alpha", "Alpha Student Plan", "international_student_plan"), TWO[1]]);
  const note = page.getByRole("note").filter({ hasText: NOTICE });
  await expect(note).toHaveCount(1);
  await expect(note).toHaveText(`Alpha Student Plan: ${NOTICE}`);
});

test("SBCs, and results saved before kinds were known, show no experimental notice", async ({ page }) => {
  await toResults(page, [TWO[0], doc("beta", "Beta Made-Up Plan", undefined)]);
  await expect(page.getByText("Experimental", { exact: false })).toHaveCount(0);
});
