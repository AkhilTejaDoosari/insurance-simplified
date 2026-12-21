import { expect, test } from "@playwright/test";
import { ACCURACY, mean, percent } from "../../app/accuracy/numbers";

/** /accuracy ("How accurate is this?"): static, no upload, no model. */
const headline = percent(mean(ACCURACY.sbc.confirmedPerRun), ACCURACY.sbc.keyedValues, 0);

for (const vp of [
  { tag: "desktop-1440", width: 1440, height: 900 },
  { tag: "phone-390", width: 390, height: 844 },
]) {
  test.describe(`accuracy page, ${vp.tag}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("opens with the headline number and no sideways scroll", async ({ page }) => {
      const res = await page.goto("/accuracy");
      expect(res?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name: "How accurate is this?" })).toBeVisible();
      await expect(page.getByTestId("headline-share")).toHaveText(headline);
      await expect(page.getByTestId("headline-share")).toBeInViewport();
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll).toBeLessThanOrEqual(client);
    });

    test("has one header, and its brand link returns home", async ({ page }) => {
      await page.goto("/accuracy");
      const brand = page.getByRole("link", { name: "Insurance Simplified home" });
      await expect(brand).toHaveCount(1);
      await brand.click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("button", { name: "Compare my documents" })).toBeVisible();
    });
  });
}
