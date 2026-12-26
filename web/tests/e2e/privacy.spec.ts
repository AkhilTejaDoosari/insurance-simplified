import { expect, test } from "@playwright/test";

/** /privacy (T025): static, reached from the link under every page. `PRIVACY_SHOTS=<dir>` writes the owner's review screenshots. */
const SHOTS = process.env.PRIVACY_SHOTS;

for (const vp of [
  { tag: "desktop-1440", width: 1440, height: 900 },
  { tag: "phone-390", width: 390, height: 844 },
]) {
  test.describe(`privacy page, ${vp.tag}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test("opens from the link under the home page, with one header and no sideways scroll", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("contentinfo").getByRole("link", { name: "Privacy" }).click();
      await expect(page).toHaveURL(/\/privacy$/);
      await expect(page.getByRole("heading", { level: 1, name: "Privacy" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Insurance Simplified home" })).toHaveCount(1);
      const { scroll, client } = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(scroll).toBeLessThanOrEqual(client);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/privacy-${vp.tag}.png`, fullPage: true });
    });

    test("every page links to it", async ({ page }) => {
      for (const path of ["/", "/demo", "/accuracy", "/privacy", "/no-such-page"]) {
        await page.goto(path);
        await expect(page.getByRole("contentinfo").getByRole("link", { name: "Privacy" })).toHaveCount(1);
      }
    });
  });
}
