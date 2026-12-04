import { expect, test, type Page } from "@playwright/test";

/** Owner order 2026-12-04 (live demo): on desktop the layout uses the whole viewport - banner,
 *  header, sidebar + main + chat - with no empty strip on the right; content that keeps a
 *  max-width is centred, never left-aligned. The phone must not regress (no sideways scroll).
 *  /demo uses the same screens and CSS as the live app. */

async function toResults(page: Page) {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click({ timeout: 10_000 });
  await expect(page.getByRole("heading", { name: "In all your plans" })).toBeVisible();
}

const box = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right) };
  });

for (const width of [1280, 1440, 1920]) {
  test(`desktop ${width}: banner, header and results span the viewport; content is centred`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await toResults(page);
    const vw = await page.evaluate(() => document.documentElement.clientWidth);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(vw);
    for (const sel of [".demo-banner", "header", "[data-demo-root] > div:has(> aside)"]) {
      const b = await box(page, sel);
      expect([sel, b.left, b.right]).toEqual([sel, 0, vw]);
    }
    // the chat panel ends at the right edge; the header's brand starts at the left
    const chat = (await page.getByRole("complementary", { name: "Ask about your plans" }).boundingBox())!;
    expect(Math.round(chat.x + chat.width)).toBe(vw);
    expect((await page.getByRole("button", { name: "Insurance Simplified home" }).boundingBox())!.x).toBeLessThan(40);
    // both panels closed: the results fill the width, or are centred when capped
    await page.getByRole("button", { name: "Close chat" }).click();
    await page.getByRole("button", { name: "Close sidebar" }).click();
    const bar = await box(page, "#filterbar");
    expect(Math.abs(bar.left - (vw - bar.right))).toBeLessThanOrEqual(2);
  });
}

test("phone 390: no sideways scroll on the landing or the results", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/demo");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await toResults(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
