import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** Owner order 2026-12-04 (demo-first): the demo notice is on every page - the live app's
 *  landing, upload and results screens, /demo, the citation viewer and the not-found page -
 *  cannot be dismissed, and covers no content on a 390 px phone. Upload, extract and compare
 *  are mocked with invented documents (no storage, no model). `BANNER_SHOTS=<dir>` also writes
 *  the owner's review screenshots. */

const TEXT = "Demo - use sample or public plan documents, not personal medical information. Deleted after 24 hours.";
const SHOTS = process.env.BANNER_SHOTS;

const CATS = [{ key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself first." }];
const fact = (id: string, quote: string) => ({
  id,
  label: "Deductible",
  column: "",
  state: "couldnt_confirm",
  quote,
  page: 1,
  categoryKey: "ded",
  value: null,
});
const DOCS = [
  { documentId: "d1", filename: "alpha-plan.pdf", pages: 2, facts: [fact("a1", "$250 per Policy Year")], openItems: [], categories: CATS, categorySearch: {} },
  { documentId: "d2", filename: "beta-plan.pdf", pages: 2, facts: [fact("b1", "$100 per Period")], openItems: [], categories: CATS, categorySearch: {} },
];
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

async function mockLive(page: Page) {
  await mockCompare(page, DOCS);
  await page.route("**/api/upload", (r) =>
    r.fulfill({
      status: 201,
      json: { sessionId: "s1", documents: DOCS.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) },
    }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: DOCS } } }));
}

async function expectBanner(page: Page) {
  const banner = page.getByRole("note", { name: "Demo notice" });
  await expect(banner).toHaveCount(1);
  await expect(banner).toBeVisible();
  await expect(banner).toHaveText(TEXT);
  await expect(banner.getByRole("button")).toHaveCount(0);
  await expect(banner.getByRole("link")).toHaveCount(0);
  // in the page flow: it scrolls away with the page and never sits over content
  const position = await banner.evaluate((el) => getComputedStyle(el).position);
  expect(["static", "relative"]).toContain(position);
  const box = (await banner.boundingBox())!;
  expect(box.y).toBeLessThanOrEqual(1);
  // nothing that follows it starts underneath it
  const overlaps = await banner.evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom;
    let next = el.nextElementSibling;
    while (next && next.getBoundingClientRect().height === 0) next = next.nextElementSibling;
    return next ? next.getBoundingClientRect().top < bottom - 0.5 : false;
  });
  expect(overlaps).toBe(false);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(box.width).toBeLessThanOrEqual(width + 0.5);
}

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

for (const vp of [
  { tag: "desktop-1366", width: 1366, height: 800 },
  { tag: "phone-390", width: 390, height: 844 },
]) {
  test.describe(`demo banner, ${vp.tag}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("live app: landing, upload and results screens", async ({ page }) => {
      await mockLive(page);
      await page.goto("/");
      await expectBanner(page);
      await shot(page, `${vp.tag}-1-landing`);
      await page.getByRole("button", { name: "Compare my documents" }).click();
      await expectBanner(page);
      await shot(page, `${vp.tag}-2-upload`);
      await page.getByLabel("Choose plan PDFs").setInputFiles([
        { name: "alpha-plan.pdf", mimeType: "application/pdf", buffer: PDF },
        { name: "beta-plan.pdf", mimeType: "application/pdf", buffer: PDF },
      ]);
      await page.getByRole("button", { name: "Read my documents" }).click();
      await expectBanner(page);
      await page.getByRole("button", { name: "See results" }).click();
      await expect(page.getByText("$250 per Policy Year").first()).toBeAttached();
      await expectBanner(page);
      await shot(page, `${vp.tag}-3-results`);
    });

    test("/demo, the citation viewer and the not-found page", async ({ page }) => {
      await page.goto("/demo");
      await expectBanner(page);
      await page.goto("/view/sess-unknown/doc-1/plan.pdf?page=1");
      await expect(page.getByRole("heading", { name: "Citation unavailable" })).toBeVisible();
      await expectBanner(page);
      const res = await page.goto("/no-such-page");
      expect(res?.status()).toBe(404);
      await expectBanner(page);
    });
  });
}
