import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

/**
 * Yellow, "Found, not fully confirmed" (owner 2026-12-12, beta.1 lane L1): a value the engine
 * checked like a verified one except its row's limitations cell shows on a plan's own card
 * with its reason, the printed limitations words (not confirmed for this row) and a page
 * link - never in a comparison cell. Upload, extract and compare are mocked in the browser;
 * every mocked body comes from the app's own read-back gate over invented plans.
 * YELLOW_SHOTS=<dir> saves desktop and phone screenshots for review.
 */

const SHOTS = process.env.YELLOW_SHOTS;
const amount = (n: string, basis: string) =>
  ({ kind: "amount", number: n, currency: "USD", text: null, basis, year_kind: null, counts_toward_deductible: null }) as NonNullable<V2Fact["value"]>;
const LIMIT = "Prior authorization is required for imaging over $500";
const CATS = [
  { key: "dx", name: "Diagnostic test", tier: 1, order: 1, explain: "X-ray or blood work." },
  { key: "spec", name: "Specialist visit", tier: 1, order: 2, explain: "Seeing a specialist." },
];
const PAGES: Record<string, string[]> = {
  d1: ["Maple Health Plan", `Diagnostic test (x-ray, blood work) $50 copay per test ${LIMIT}\nSpecialist visit $40 copay per visit`],
  d2: ["Birch Health Plan", "Diagnostic test (x-ray, blood work) $30 copay per test\nSpecialist visit $60 copay per visit"],
};
const fact = (o: Partial<V2Fact> & Pick<V2Fact, "id" | "label" | "quote" | "page">): V2Fact => ({ column: "In-Network Provider", state: "verified", categoryKey: null, value: null, ...o });
const SAVED: V2Document[] = [
  {
    documentId: "d1",
    filename: "maple-health.pdf",
    pages: 2,
    facts: [
      fact({
        id: "a1", label: "Diagnostic test (x-ray, blood work)", quote: "$50 copay per test", page: 2, categoryKey: "dx", state: "couldnt_confirm",
        yellow: { reason: "governing_text_unverified", value: amount("50", "per_visit"), limitation: LIMIT },
      }),
      fact({ id: "a2", label: "Specialist visit", quote: "$40 copay per visit", page: 2, categoryKey: "spec", value: amount("40", "per_visit") }),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
    checksIncomplete: false,
  },
  {
    documentId: "d2",
    filename: "birch-health.pdf",
    pages: 2,
    facts: [
      fact({ id: "b1", label: "Diagnostic test (x-ray, blood work)", quote: "$30 copay per test", page: 2, categoryKey: "dx", value: amount("30", "per_visit") }),
      fact({ id: "b2", label: "Specialist visit", quote: "$60 copay per visit", page: 2, categoryKey: "spec", value: amount("60", "per_visit") }),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
    checksIncomplete: false,
  },
];
const SESSION = SAVED.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages, pages: PAGES[d.documentId] }));
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

async function open(page: Page, docs: V2Document[]) {
  await page.route("**/api/upload-options", (r) => r.fulfill({ status: 200, json: { cloudUploads: true } }));
  await page.route("**/api/upload", (r) =>
    r.fulfill({ status: 201, json: { sessionId: "s1", documents: docs.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) } }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: docs } } }));
  await mockCompare(page, docs as never);
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles(docs.map((d) => ({ name: d.filename, mimeType: "application/pdf", buffer: PDF })));
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
}

test.use({ viewport: { width: 1440, height: 900 } });

test("with its flag off (default) a yellow value is plain couldn't confirm on the card", async ({ page }) => {
  const docs = confirmSavedEngineDocuments(SAVED, SESSION).filter((d) => d.documentId === "d1");
  expect(docs[0].facts[0].yellow).toBeUndefined();
  await open(page, docs);
  await expect(page.getByRole("row", { name: /^Diagnostic test/ })).toContainText("Couldn't confirm");
  await expect(page.getByText("Found, not fully confirmed")).toHaveCount(0);
});

test("with its flag on one plan's card shows a yellow value with its reason, limitation words and page", async ({ page }) => {
  process.env.DISPLAY_FOUND_NOT_CONFIRMED = "1";
  const docs = confirmSavedEngineDocuments(SAVED, SESSION).filter((d) => d.documentId === "d1");
  delete process.env.DISPLAY_FOUND_NOT_CONFIRMED;
  expect(docs[0].facts[0].yellow).toBeDefined(); // the read-back gate re-confirmed it
  await open(page, docs);
  const row = page.getByRole("row", { name: /^Diagnostic test/ });
  await expect(row).toContainText("Found, not fully confirmed");
  await expect(row).toContainText("$50");
  await expect(row).toContainText("couldn't confirm the limitations for this row");
  await expect(row).toContainText(`(not confirmed for this row): “${LIMIT}”`);
  await expect(row.getByRole("button", { name: /Page 2/ })).toBeVisible();
  if (SHOTS)
    for (const [tag, size] of [["desktop-1440", { width: 1440, height: 900 }], ["phone-390", { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(size);
      // on a phone the chat opens over the results: close it to see the card
      const close = page.getByRole("button", { name: "Close", exact: false });
      if (await close.first().isVisible()) await close.first().click();
      await row.scrollIntoViewIfNeeded();
      await row.screenshot({ path: join(SHOTS, `yellow-card-${tag}.png`) });
      await page.screenshot({ path: join(SHOTS, `yellow-page-${tag}.png`), fullPage: true });
    }
});

test("the comparison table shows a yellow value as plain couldn't confirm", async ({ page }) => {
  const docs = confirmSavedEngineDocuments(SAVED, SESSION);
  await open(page, docs);
  const table = page.locator("table").first();
  const row = table.getByRole("row", { name: /^Diagnostic test/ });
  await expect(row).toContainText("Couldn't confirm");
  await expect(row).toContainText("$30");
  await expect(page.getByText("Found, not fully confirmed")).toHaveCount(0);
  await expect(page.getByText(LIMIT, { exact: false })).toHaveCount(0);
  if (SHOTS) await table.screenshot({ path: join(SHOTS, "yellow-compare-desktop-1440.png") });
});

/* ---------------------------------------------------------------- lane X: outside reference */

const REF = "Please refer to your preventive schedule for additional information.";
const OUTSIDE_PAGES: Record<string, string[]> = {
  d3: ["Cedar Health Plan", `Preventive care $0 copay per visit ${REF}`, "Your preventive services list is printed by your employer."],
};
const OUTSIDE: V2Document[] = [
  {
    documentId: "d3",
    filename: "cedar-health.pdf",
    pages: 3,
    facts: [
      fact({
        id: "c1", label: "Preventive care", quote: "$0 copay per visit", page: 2, categoryKey: "dx", state: "couldnt_confirm",
        yellow: { reason: "outside_reference", value: amount("0", "per_visit"), limitation: null, referencePage: 2, reference: [REF] },
      }),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
    checksIncomplete: false,
  },
];
const OUTSIDE_SESSION = OUTSIDE.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages, pages: OUTSIDE_PAGES[d.documentId] }));

test("with its flag off (default) a 'depends on another document' value is plain couldn't confirm", async ({ page }) => {
  delete process.env.DISPLAY_YELLOW_OUTSIDE_REFERENCE;
  const docs = confirmSavedEngineDocuments(OUTSIDE, OUTSIDE_SESSION);
  expect(docs[0].facts[0].yellow).toBeUndefined(); // the read-back gate drops it
  await open(page, docs);
  const row = page.getByRole("row", { name: /^Diagnostic test/ });
  await expect(row).toContainText("Couldn't confirm");
  await expect(page.getByText("Depends on another document")).toHaveCount(0);
  await expect(page.getByText(REF, { exact: false })).toHaveCount(0);
});

test("with its flag on the card shows the value, 'Depends on another document — check page 2' and the printed words", async ({ page }) => {
  process.env.DISPLAY_YELLOW_OUTSIDE_REFERENCE = "1";
  try {
    const docs = confirmSavedEngineDocuments(OUTSIDE, OUTSIDE_SESSION);
    expect(docs[0].facts[0].yellow?.reason).toBe("outside_reference");
    await open(page, docs);
    const row = page.getByRole("row", { name: /^Diagnostic test/ });
    await expect(row).toContainText("Found, not fully confirmed");
    await expect(row).toContainText("$0");
    await expect(row).toContainText("Depends on another document — check page 2");
    await expect(row).toContainText(`“${REF}”`);
    await expect(row).not.toContainText("Verified");
    const link = row.locator(`div:has-text("Depends on another document")`).getByRole("button", { name: /Page 2/ }).first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page.getByRole("dialog")).toBeVisible(); // the PDF opens at that page
    if (SHOTS) {
      await page.keyboard.press("Escape");
      for (const [tag, size] of [["desktop-1440", { width: 1440, height: 900 }], ["phone-390", { width: 390, height: 844 }]] as const) {
        await page.setViewportSize(size);
        const close = page.getByRole("button", { name: "Close", exact: false });
        if (await close.first().isVisible()) await close.first().click();
        await row.scrollIntoViewIfNeeded();
        await row.screenshot({ path: join(SHOTS, `outside-card-${tag}.png`) });
        await page.screenshot({ path: join(SHOTS, `outside-page-${tag}.png`), fullPage: true });
      }
    }
  } finally {
    delete process.env.DISPLAY_YELLOW_OUTSIDE_REFERENCE;
  }
});
