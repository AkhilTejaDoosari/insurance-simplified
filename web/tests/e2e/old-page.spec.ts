import { expect, test, type Page } from "@playwright/test";

/** After a release, a page the browser kept asks for a file that is gone (seen on the live site,
 *  2026-12-27: a blank "Application error" page). The page loads itself again once; if that does
 *  not help it says so in plain words, and never loops. */

const HOME = "Understand and compare US health plans";

/** The home page's own file is missing for the first `times` page loads. */
async function withoutItsFile(page: Page, times: number) {
  let loads = 0;
  await page.route(/\/$/, (r) => {
    if (r.request().isNavigationRequest()) loads++;
    return r.continue();
  });
  await page.route(/\/_next\/static\/chunks\/app\/page[-.]/, (r) =>
    loads <= times ? r.fulfill({ status: 404, body: "" }) : r.continue());
  return () => loads;
}

test("an old page whose file is gone loads the new page by itself", async ({ page }) => {
  const loads = await withoutItsFile(page, 1);
  await page.goto("/");
  await expect.poll(loads).toBe(2);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(HOME);
  await page.getByRole("button", { name: "Compare my documents" }).click(); // the page works
  await expect(page.getByLabel("Choose plan PDFs")).toBeAttached();
  expect(loads()).toBe(2);
});

// The plain message (app/global-error.tsx) shows only in a production build: the development
// server these tests use leaves the page as it was. Its words: tests/unit/global-error.test.tsx.
test("a page that still cannot start does not load again and again", async ({ page }) => {
  const loads = await withoutItsFile(page, 99);
  await page.goto("/");
  await expect.poll(loads).toBe(2);
  await page.waitForTimeout(3000);
  expect(loads()).toBe(2);
});
