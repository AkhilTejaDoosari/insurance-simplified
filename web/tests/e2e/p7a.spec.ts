import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** P7a (PROGRESS.md): web screens that need nothing new from the engine, on "/" (the
 *  user's own documents). Upload and extract are mocked with invented plans; no real
 *  insurance PDF, no model, no storage. Set P7A_SHOTS=<dir> to also save the screenshots
 *  for the owner review. */

const SHOTS = process.env.P7A_SHOTS;
const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(400); // gauges finish their arc
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" }); // dev-server badge
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself before the plan starts paying its share." },
  { key: "oop", name: "Most you pay in a year", tier: 1, order: 2, explain: "The out-of-pocket maximum: after this, the plan pays all covered costs." },
  { key: "er", name: "ER visit", tier: 1, order: 3, explain: "Emergency room care." },
  { key: "coins", name: "Coinsurance", tier: 2, order: 4, explain: "Your share of each bill after the deductible." },
];
const amount = (n: string, basis: string) => ({
  kind: "amount", number: n, currency: "USD", text: null, basis, year_kind: basis === "per_year" ? "policy" : null, counts_toward_deductible: null,
});
const verified = (id: string, label: string, quote: string, page: number, categoryKey: string, n: string, basis: string, plain: string) => ({
  // plainChecked: the engine's judge confirmed the line the screen rebuilds (D-093)
  id, label, column: "", state: "verified", quote, page, categoryKey, value: amount(n, basis), plain, plainChecked: true,
});
const unsure = (id: string, label: string, quote: string, page: number, categoryKey: string) => ({
  id, label, column: "", state: "couldnt_confirm", quote, page, categoryKey, value: null,
});

/** Five invented plans (made-up names and numbers). */
const NAMES = ["alpha-student-plan", "beta-travel-plan", "gamma-campus-care", "delta-scholar-shield", "epsilon-visitor-guard"];
const DOCS5 = NAMES.map((name, i) => {
  const ded = String(100 + i * 75);
  const oop = String(2000 + i * 1500);
  return {
    documentId: `d${i + 1}`,
    filename: `${name}.pdf`,
    pages: 4,
    facts: [
      verified(`${i}a`, "Deductible", `$${ded} per Policy Year`, 1, "ded", ded, "per_year", `You pay the first $${ded} of covered care each year.`),
      verified(`${i}b`, "Out-of-Pocket Maximum", `$${oop} per Policy Year`, 1, "oop", oop, "per_year", `The most you pay for covered care in a year is $${oop}.`),
      i % 2
        ? unsure(`${i}c`, "Emergency Room", "Emergency room: see schedule", 2, "er")
        : verified(`${i}c`, "Emergency Room", `$${50 + i * 25} copay per visit`, 2, "er", String(50 + i * 25), "per_visit", `You pay $${50 + i * 25} for each ER visit.`),
      verified(`${i}d`, "Coinsurance", `${80 - i * 5}% after Deductible`, 2, "coins", String(80 - i * 5), "not_stated", ""),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
  };
});

const STUB_PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

async function mockRead(page: Page, docs: typeof DOCS5) {
  await page.route("**/api/upload", (r) =>
    r.fulfill({
      status: 201,
      json: { sessionId: "s1", documents: docs.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) },
    }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: docs } } }));
  await mockCompare(page, docs); // the engine's comparison (POST /api/compare, D-070)
}

async function toResults(page: Page, docs: typeof DOCS5) {
  await mockRead(page, docs);
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page
    .getByLabel("Choose plan PDFs")
    .setInputFiles(docs.map((d) => ({ name: d.filename, mimeType: "application/pdf", buffer: STUB_PDF })));
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByRole("heading", { name: "In all your plans" })).toBeVisible();
}

async function blankPdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([300, 300]);
  return Buffer.from(await doc.save());
}

test.describe("desktop 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("fonts: the system font for text, headings and numbers; no web font is loaded (owner 2026-12-04)", async ({ page }) => {
    const foreign: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") foreign.push(u.hostname);
    });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const fonts = await page.evaluate(() => ({
      body: getComputedStyle(document.body).fontFamily,
      lede: getComputedStyle(document.querySelector("p")!).fontFamily,
      h1: getComputedStyle(document.querySelector("h1")!).fontFamily,
      numbers: getComputedStyle(document.body).fontVariantNumeric,
      // the dev server's own error overlay registers "__nextjs-*" faces; not the app's
      faces: [...document.fonts].map((f) => f.family).filter((f) => !f.startsWith("__nextjs")),
    }));
    // Chromium reports BlinkMacSystemFont as "system-ui"
    for (const f of [fonts.body, fonts.lede, fonts.h1])
      expect(f).toMatch(/^-apple-system, (BlinkMacSystemFont|"system-ui"), "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif$/);
    expect(fonts.numbers).toBe("tabular-nums");
    expect(fonts.faces).toEqual([]); // nothing bundled: no @font-face at all
    expect(foreign).toEqual([]); // no font (or anything else) from a third party
  });

  // P8b: the 24-hour deletion is now code (read refusal + expiry sweep), so the upload
  // screen states it again. Owner 2026-11-29: the live landing states it too, once, in the
  // upload screen's words (its "You upload" step); before, the landing expected toHaveCount(0).
  test("the live landing and the upload screen say files are deleted after 24 hours", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Understand and compare US health plans (Summary of Benefits and Coverage)." })).toBeVisible();
    await expect(page.getByText(/^One to five plan PDFs\. Deleted after 24 hours\.$/)).toBeVisible();
    // Owner 2026-12-04 (demo-first): the demo notice on every page also says "Deleted after 24
    // hours."; the page itself still says it once, outside that notice.
    const outsideNotice = page.locator("body > :not(.demo-banner)");
    await expect(page.getByRole("note", { name: "Demo notice" }).getByText(/24 hours/)).toHaveCount(1);
    await expect(outsideNotice.getByText(/24 hours/)).toHaveCount(1);
    await page.getByRole("button", { name: "Compare my documents" }).click();
    await expect(page.getByRole("heading", { name: "Compare or understand your plans" })).toBeVisible();
    await expect(page.getByText(/^Deleted after 24 hours\./)).toBeVisible();
    await expect(outsideNotice.getByText(/24 hours/)).toHaveCount(1);
  });

  test("upload checks: type, size, pages and text layer, before anything is sent", async ({ page }) => {
    let uploads = 0;
    await page.route("**/api/upload", (r) => {
      uploads++;
      return r.fulfill({ status: 500, json: {} });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Compare my documents" }).click();
    await expect(page.getByText("Up to 5 files, 20 MB and 200 pages each, with selectable text")).toBeVisible();
    await page.getByLabel("Choose plan PDFs").setInputFiles([
      { name: "plan-a.pdf", mimeType: "application/pdf", buffer: readFileSync("tests/fixtures/plan-a.pdf") },
      { name: "scanned-plan.pdf", mimeType: "application/pdf", buffer: await blankPdf(2) },
      { name: "very-long-plan.pdf", mimeType: "application/pdf", buffer: await blankPdf(201) },
      { name: "renamed.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf at all") },
      { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
    ]);
    const row = (name: string) => page.getByRole("alert").filter({ hasText: name });
    await expect(row("scanned-plan.pdf")).toContainText("This looks like a scanned PDF");
    await expect(row("very-long-plan.pdf")).toContainText("This PDF has 201 pages. The limit is 200 pages");
    await expect(row("renamed.pdf")).toContainText("isn't a PDF inside");
    await expect(row("notes.txt")).toContainText("This isn't a PDF, so it was not added.");
    await expect(page.getByRole("button", { name: "Remove plan-a.pdf" })).toBeVisible(); // the text PDF is kept
    await expect(page.getByRole("button", { name: /Remove (scanned|very-long|renamed)/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Read my documents" })).toBeEnabled();
    expect(uploads).toBe(0);
  });

  test("files the server refuses come back to the upload screen with its reason", async ({ page }) => {
    await page.route("**/api/upload", (r) =>
      r.fulfill({
        status: 422,
        json: {
          error: { code: "UNPROCESSABLE_DOCUMENTS", message: "One or more files could not be processed." },
          failures: [{ filename: "beta-travel-plan.pdf", reason: "This file looks corrupt, encrypted, or isn't a readable PDF." }],
        },
      }),
    );
    await page.goto("/");
    await page.getByRole("button", { name: "Compare my documents" }).click();
    await page.getByLabel("Choose plan PDFs").setInputFiles([
      { name: "alpha-student-plan.pdf", mimeType: "application/pdf", buffer: STUB_PDF },
      { name: "beta-travel-plan.pdf", mimeType: "application/pdf", buffer: STUB_PDF },
    ]);
    await page.getByRole("button", { name: "Read my documents" }).click();
    await expect(page.getByRole("heading", { name: "Compare or understand your plans" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "beta-travel-plan.pdf" })).toContainText("looks corrupt");
    await expect(page.getByRole("button", { name: "Remove alpha-student-plan.pdf" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove beta-travel-plan.pdf" })).toHaveCount(0);
  });

  test("find my documents: guide, prompt from a template, then back to upload", async ({ page }) => {
    let api = 0;
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith("/api/")) api++;
    });
    await page.goto("/");
    await page.getByRole("button", { name: "I don't have my documents" }).click();
    await expect(page.getByRole("heading", { name: "Find your plan documents" })).toBeVisible();
    await expect(page.getByText("In your browser, choose Print, then Save as PDF, and upload it.")).toBeVisible();
    await expect(page.getByText(/we never show it as a checked fact/)).toBeVisible();
    await expect(page.getByText("If an insurer won't give you its plan terms in writing, treat that as a warning sign.")).toBeVisible();
    await expect(page.getByText(/can't tell you whether better plans exist/)).toBeVisible();
    await page.getByLabel("State and city").fill("Texas, Denton");
    await page.getByLabel("ZIP code").fill("76201");
    await page.getByLabel("Age", { exact: true }).fill("27");
    await page.getByLabel("How you'll get coverage").selectOption("Through my school");
    await page.getByRole("button", { name: "Create my prompt" }).click();
    const prompt = page.getByLabel("Your prompt");
    await expect(prompt).toHaveValue(/Location: United States, Texas, Denton, ZIP code 76201/);
    await expect(prompt).toHaveValue(/Only include links you actually opened/);
    await expect(prompt).toHaveValue(/Do not rank or recommend/);
    // nothing on the page asks for immigration status or an ID number
    await expect(page.getByLabel(/immigration|passport|social security|ID number/i)).toHaveCount(0);
    expect(api).toBe(0); // template only: no AI call, no cost
    await page.getByRole("button", { name: "I have my documents now" }).click();
    await expect(page.getByRole("heading", { name: "Compare or understand your plans" })).toBeVisible();
  });

  test("contact the insurer: drafts open the user's own mail app with every open question", async ({ page }) => {
    await toResults(page, DOCS5.slice(0, 2));
    const card = page.locator("h3", { hasText: "Beta travel plan" }).locator("..");
    await expect(card.getByText(/We don't read contact details from your documents yet/)).toBeVisible();
    const ask = card.getByRole("link", { name: /Email my 1 open question/ });
    const href = (await ask.getAttribute("href")) ?? "";
    expect(href.startsWith("mailto:?subject=Question%20about%20Beta%20travel%20plan&body=")).toBe(true);
    const body = new URLSearchParams(href.split("?")[1]).get("body") ?? "";
    expect(body).toContain("My member number: ____");
    expect(body).toContain("- ER visit: I could not confirm the amount on page 2. What is it?");
    const req = (await card.getByRole("link", { name: "Request the plan documents" }).getAttribute("href")) ?? "";
    expect(new URLSearchParams(req.split("?")[1]).get("body")).toContain("Summary of Benefits and Coverage (SBC)");
    await expect(card.getByRole("button", { name: "Copy the email text" })).toBeVisible();
    await card.scrollIntoViewIfNeeded();
  });

  test("explained view by default; the compact view hides the explanations", async ({ page }) => {
    await toResults(page, DOCS5.slice(0, 2));
    const explain = page.getByText("The amount you pay yourself before the plan starts paying its share.").first();
    await expect(explain).toBeVisible();
    // the plain line is rebuilt from the verified value; the saved sentence in the fixture
    // never shows (owner #38-1, D-062) - since D-095 the deductible's explaining sentence
    const line = page.getByText("You pay the first $100 of covered care each year before the plan starts paying.").first();
    await expect(line).toBeVisible();
    await expect(page.getByText("You pay the first $100 of covered care each year.")).toHaveCount(0);
    // a glossary term in the line: tap shows its general definition, Escape hides it (D-095)
    const term = page.getByRole("button", { name: "covered care" }).first();
    await term.click();
    await expect(page.getByRole("tooltip")).toHaveText("Care the plan pays for under its terms. Care the plan excludes does not count.");
    await term.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    const toggle = page.getByRole("button", { name: "Compact view" });
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.click();
    await expect(explain).toBeHidden();
    await expect(line).toBeHidden();
    await expect(page.getByRole("button", { name: "Explained view" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Explained view" }).click();
    await expect(explain).toBeVisible();
  });
});

test.describe("laptop 1366", () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test("5 plans readable side by side with both panels closed", async ({ page }) => {
    await toResults(page, DOCS5);
    await page.getByRole("button", { name: "Close sidebar" }).click();
    await page.getByRole("button", { name: "Close chat" }).click();
    await expect(page.getByText(/Showing \d of 5/)).toHaveCount(0); // nothing hidden
    const table = page.locator("table").first();
    const heads = table.locator("thead tr").nth(1).locator("th");
    await expect(heads).toHaveCount(6); // benefit + 5 plans
    const m = await table.evaluate((t) => {
      const wrap = t.parentElement!;
      const cols = [...t.querySelectorAll("thead tr:nth-child(2) th")].slice(1).map((th) => th.getBoundingClientRect());
      const fam = [...t.querySelectorAll("thead tr:first-child th")].slice(1) as HTMLElement[];
      const cells = [...t.querySelectorAll("tbody td")] as HTMLElement[];
      const small = cells.filter((c) => c.innerText.trim()).map((c) => parseFloat(getComputedStyle(c).fontSize));
      return {
        widths: cols.map((r) => r.width),
        right: Math.max(...cols.map((r) => r.right)),
        wrapRight: wrap.getBoundingClientRect().right,
        wrapScroll: wrap.scrollWidth - wrap.clientWidth,
        clipped: fam.filter((h) => h.scrollWidth > h.clientWidth + 1).length,
        minFont: Math.min(...small),
        pageScroll: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(m.widths).toHaveLength(5);
    for (const w of m.widths) expect(w).toBeGreaterThanOrEqual(150); // a readable plan column
    expect(m.right).toBeLessThanOrEqual(m.wrapRight + 1); // all five on screen, no sideways scroll
    expect(m.wrapScroll).toBeLessThanOrEqual(1);
    expect(m.pageScroll).toBeLessThanOrEqual(0);
    expect(m.clipped).toBe(0); // plan names not cut off
    expect(m.minFont).toBeGreaterThanOrEqual(13);
    for (const n of ["Alpha student plan", "Epsilon visitor guard"]) await expect(table.getByText(n)).toBeVisible();
  });
});

test.describe("phone 390", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("sidebar and chat are full-screen panels; two plans on screen, swipe for the rest", async ({ page }) => {
    await toResults(page, DOCS5.slice(0, 3));
    await expect(page.getByText("Showing 2 of 3 at a time — swipe the table for the others")).toBeVisible();
    const body = page.getByRole("region", { name: /Comparison table/ }).first();
    const sw = await body.evaluate((el) => {
      const cols = [...el.querySelectorAll("tbody tr:not([class]) td")].slice(0, 3).map((td) => td.getBoundingClientRect());
      return { client: el.clientWidth, scroll: el.scrollWidth, visible: cols.filter((r) => r.right <= el.getBoundingClientRect().right + 1).length };
    });
    expect(sw.scroll).toBeGreaterThan(sw.client * 1.2);
    expect(sw.visible).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    await page.getByRole("button", { name: /Documents and needs/ }).click();
    const sheet = page.getByRole("dialog", { name: "Documents and needs" });
    await expect(sheet).toBeVisible();
    const sb = await sheet.boundingBox();
    expect(sb?.width).toBe(390);
    expect(sb?.height).toBeGreaterThanOrEqual(800);
    await page.getByRole("button", { name: "Close sidebar" }).click();

    await page.getByRole("button", { name: "Ask about your plans" }).click();
    const chat = page.getByRole("dialog", { name: "Ask about your plans" });
    await expect(chat).toBeVisible();
    const cb = await chat.boundingBox();
    expect(cb?.width).toBe(390);
    expect(cb?.height).toBeGreaterThanOrEqual(800);
    await page.keyboard.press("Escape");
    await expect(chat).toBeHidden();
  });

});

/* ---------- screenshots for the owner review (P7A_SHOTS=<dir>): every changed screen ---------- */
const VIEWS = [
  { tag: "desktop-1366", viewport: { width: 1366, height: 768 }, phone: false },
  { tag: "desktop-1440", viewport: { width: 1440, height: 900 }, phone: false },
  { tag: "phone", viewport: { width: 390, height: 844 }, phone: true },
] as const;

for (const v of VIEWS)
  test.describe(`screenshots ${v.tag}`, () => {
    test.use({ viewport: v.viewport, ...(v.phone ? { isMobile: true, hasTouch: true } : {}) });
    test.skip(!SHOTS, "screenshots only (P7A_SHOTS)");

    test("landing, upload checks, find", async ({ page }) => {
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);
      await shot(page, `landing-${v.tag}`);
      await page.getByRole("button", { name: "Compare my documents" }).click();
      await page.getByLabel("Choose plan PDFs").setInputFiles([
        { name: "plan-a.pdf", mimeType: "application/pdf", buffer: readFileSync("tests/fixtures/plan-a.pdf") },
        { name: "scanned-plan.pdf", mimeType: "application/pdf", buffer: await blankPdf(1) },
        { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
      ]);
      await expect(page.getByRole("alert").filter({ hasText: "scanned-plan.pdf" })).toBeVisible();
      await shot(page, `upload-checks-${v.tag}`);
      await page.goto("/");
      await page.getByRole("button", { name: "I don't have my documents" }).click();
      await page.getByLabel("State and city").fill("Texas, Denton");
      await page.getByLabel("Age", { exact: true }).fill("27");
      await page.getByRole("button", { name: "Create my prompt" }).click();
      await shot(page, `find-${v.tag}`);
    });

    test("results: 2 plans, compact view, contact cards", async ({ page }) => {
      await toResults(page, DOCS5.slice(0, 2));
      await shot(page, `results-2-plans-${v.tag}`);
      await page.locator("h2", { hasText: "Contact the insurer" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/contact-insurer-${v.tag}.png` });
      await page.getByRole("button", { name: "Compact view" }).click();
      await shot(page, `results-compact-${v.tag}`);
    });

    test("results: 5 plans", async ({ page }) => {
      await toResults(page, DOCS5);
      if (!v.phone) {
        await shot(page, `results-5-plans-panels-open-${v.tag}`);
        await page.getByRole("button", { name: "Close sidebar" }).click();
        await page.getByRole("button", { name: "Close chat" }).click();
      }
      await shot(page, `results-5-plans-${v.tag}`);
      if (v.phone) {
        const table = page.getByRole("region", { name: /Comparison table/ }).first();
        await table.scrollIntoViewIfNeeded();
        await page.evaluate(() => window.scrollBy(0, -160));
        await table.evaluate((el) => el.scrollBy({ left: 400 }));
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${SHOTS}/results-5-plans-swiped-${v.tag}.png` });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.getByRole("button", { name: /Documents and needs/ }).click();
        await page.screenshot({ path: `${SHOTS}/sidebar-${v.tag}.png` });
        await page.getByRole("button", { name: "Close sidebar" }).click();
        await page.getByRole("button", { name: "Ask about your plans" }).click();
        await page.screenshot({ path: `${SHOTS}/chat-${v.tag}.png` });
      }
    });
  });
