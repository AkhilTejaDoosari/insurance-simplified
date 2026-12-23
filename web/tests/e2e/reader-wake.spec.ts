import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** 002 US2: the reading engine's server sleeps when unused. What the visitor sees while it starts,
 *  when it can't, and that opening a page never wakes it. Everything the server would answer is
 *  mocked; the PDFs are the generated ones in tests/fixtures. T042_SHOTS=<dir> also saves the
 *  screenshots for the owner (1280 and 390 wide). */

const STARTING = "The reader is starting. This takes about 2 minutes.";
const UNAVAILABLE = "The reading service is unavailable right now. Please try again later.";
const CONSENT = /Let Claude read the pages/;
const FILES = ["plan-a.pdf", "plan-b.pdf"].map((f) => path.join(__dirname, "../fixtures", f));

const CATS = [{ key: "ded", name: "Deductible", tier: 1, order: 1, explain: "What you pay first." }];
const DOCS = ["plan-a.pdf", "plan-b.pdf"].map((filename, i) => ({
  documentId: `d${i + 1}`,
  filename,
  pages: 2,
  facts: [{ id: `f${i}`, label: "Deductible", column: "", state: "couldnt_confirm", quote: "Deductible: see page 1", page: 1, categoryKey: "ded", value: null }],
  openItems: [],
  categories: CATS,
  categorySearch: {},
}));
const job = (i: number, status: string) => ({ documentId: `d${i + 1}`, filename: DOCS[i].filename, status, attempts: 0, cancelRequested: false, errorCode: null });

type State = "asleep" | "waking" | "awake" | "unavailable";
interface World {
  state: State;
  /** What a POST answers, and the state from then on. */
  onWake: State;
  calls: string[];
  uploads: number;
  consents: unknown[];
}

async function world(page: Page, start: Partial<World> = {}): Promise<World> {
  const w: World = { state: "asleep", onWake: "waking", calls: [], uploads: 0, consents: [], ...start };
  await page.route("**/api/engine/wake", (r) => {
    w.calls.push(r.request().method());
    if (r.request().method() === "POST" && w.state === "asleep") {
      if (w.onWake !== "unavailable") w.state = w.onWake;
      return r.fulfill({ json: { state: w.onWake } });
    }
    return r.fulfill({ json: { state: w.state } });
  });
  await page.route("**/api/upload-options", (r) =>
    r.fulfill({ json: w.state === "awake" ? { cloudUploads: true, uploadJudge: "gemini_paid" } : { cloudUploads: false, undecided: true } }),
  );
  await page.route("**/api/upload", (r) => {
    w.uploads++;
    return r.fulfill({ status: 201, json: { sessionId: "s1", documents: [] } });
  });
  await page.route("**/api/extract", (r) => {
    w.consents.push((r.request().postDataJSON() as { cloudConsent: unknown }).cloudConsent);
    return r.fulfill({ json: { engine: { documents: DOCS } } });
  });
  return w;
}

async function choose(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles(FILES);
  await expect(page.getByText("plan-b.pdf")).toBeVisible();
}
const line = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const readButton = (page: Page) => page.getByRole("button", { name: "Read my documents" });

async function shoot(page: Page, name: string) {
  // at phone width nothing may need sideways scrolling
  for (const [suffix, width, height] of [["desktop-1280", 1280, 900], ["mobile-390", 390, 844]] as const) {
    if (width < 900) {
      // a phone starts with both side panels closed
      for (const name of ["Close sidebar", "Close chat"]) {
        const close = page.getByRole("button", { name });
        if (await close.count()) await close.click();
      }
    }
    await page.setViewportSize({ width, height });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const dir = process.env.T042_SHOTS;
    if (!dir) continue;
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/${name}-${suffix}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test.use({ viewport: { width: 1280, height: 900 } });
test.setTimeout(60_000);

test("opening pages never asks for the engine", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (/\/api\/(engine|compare|extract|upload$)/.test(r.url())) asked.push(`${r.method()} ${r.url()}`);
  });
  await world(page);
  await page.goto("/accuracy");
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await expect(readButton(page)).toBeVisible();
  await page.getByRole("button", { name: "I don't have my documents" }).click();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
});

test("choosing files wakes the engine; the files wait, and the AI choice appears once it is awake", async ({ page }) => {
  const w = await world(page);
  await choose(page);
  await expect(line(page, STARTING)).toBeVisible();
  await expect(readButton(page)).toBeDisabled();
  await expect(page.getByLabel(CONSENT)).toHaveCount(0);
  await shoot(page, "1-upload-starting");
  expect(w.calls.filter((c) => c === "POST")).toHaveLength(1);

  w.state = "awake";
  await page.getByLabel(CONSENT).check({ timeout: 15_000 });
  await expect(page.getByText(STARTING)).toHaveCount(0);
  await expect(page.getByText("plan-a.pdf")).toBeVisible();
  await shoot(page, "2-upload-awake");
  await readButton(page).click();
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible();
  expect(w.uploads).toBe(1);
  expect(w.consents).toEqual([true]);
});

test("the engine fell asleep while the visitor was choosing: the click waits, then reads with the choice made", async ({ page }) => {
  const w = await world(page, { state: "awake" });
  await choose(page);
  await page.getByLabel(CONSENT).check();
  w.state = "asleep";
  await readButton(page).click();
  await expect(line(page, STARTING)).toBeVisible();
  expect(w.uploads).toBe(0);
  w.state = "awake";
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible({ timeout: 15_000 });
  expect(w.uploads).toBe(1);
  expect(w.consents).toEqual([true]);
});

test("a wake that is refused says so and keeps the files; trying again works", async ({ page }) => {
  const w = await world(page, { onWake: "unavailable" });
  await choose(page);
  await expect(line(page, UNAVAILABLE)).toBeVisible();
  await expect(page.getByText("plan-a.pdf")).toBeVisible();
  await shoot(page, "3-upload-unavailable");
  await readButton(page).click();
  await expect(line(page, UNAVAILABLE)).toBeVisible();
  expect(w.uploads).toBe(0);
  w.state = "awake";
  await readButton(page).click();
  await expect(page.getByLabel(CONSENT)).toBeVisible(); // not offered before: the visitor chooses first
  expect(w.uploads).toBe(0);
  await readButton(page).click();
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible();
  expect(w.consents).toEqual([false]);
});

test("the visitor can leave while it starts; the asking stops and the files stay chosen", async ({ page }) => {
  const w = await world(page);
  await choose(page);
  await expect(line(page, STARTING)).toBeVisible();
  await page.getByRole("button", { name: "Insurance Simplified home" }).click();
  await page.waitForTimeout(500);
  const before = w.calls.length;
  await page.waitForTimeout(6_000);
  expect(w.calls.length).toBe(before);
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await expect(page.getByText("plan-a.pdf")).toBeVisible();
});

test("documents still queued when the server slept: it is woken for them and they are not sent twice", async ({ page }) => {
  const w = await world(page, { state: "awake" });
  await page.unroute("**/api/extract");
  await page.route("**/api/extract", (r) => r.fulfill({ status: 202, json: { sessionId: "s1", jobs: [job(0, "uploaded"), job(1, "uploaded")] } }));
  let done = false;
  await page.route("**/api/jobs/s1", (r) =>
    r.fulfill({
      json: done
        ? { done: true, jobs: [job(0, "completed"), job(1, "completed")], engine: { documents: DOCS } }
        : { done: false, jobs: [job(0, "uploaded"), job(1, "uploaded")] },
    }),
  );
  await choose(page);
  await expect(page.getByLabel(CONSENT)).toBeVisible();
  await readButton(page).click();
  await expect(page.getByRole("heading", { name: "Reading your documents" })).toBeVisible();
  w.state = "asleep";
  await expect(line(page, STARTING)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Cancel reading" })).toBeVisible();
  await shoot(page, "4-reading-starting");
  w.state = "unavailable";
  await expect(page.getByRole("alert").filter({ hasText: UNAVAILABLE })).toBeVisible({ timeout: 15_000 });
  await shoot(page, "5-reading-unavailable");
  w.state = "awake";
  await page.getByRole("button", { name: "Try again" }).click();
  done = true;
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible({ timeout: 15_000 });
  expect(w.uploads).toBe(1);
});

test("a comparison asked for while it sleeps waits and is repeated by itself; no false note about AI", async ({ page }) => {
  const w = await world(page, { state: "awake" });
  await mockCompare(page, DOCS);
  let asked = 0;
  await page.route("**/api/compare", (r) => {
    asked++;
    if (w.state !== "awake") return r.fulfill({ status: 202, json: { state: "waking" } });
    return r.fallback();
  });
  await choose(page);
  await expect(page.getByLabel(CONSENT)).toBeVisible();
  await readButton(page).click();
  await expect(page.getByRole("button", { name: "See results" })).toBeVisible();
  w.state = "waking";
  await page.getByRole("button", { name: "See results" }).click();
  await expect(line(page, STARTING)).toBeVisible();
  await expect(page.getByText("We couldn't compare these plans")).toHaveCount(0);
  await expect(page.getByText("read without AI checks")).toHaveCount(0);
  expect(asked).toBe(1);
  await shoot(page, "6-comparison-starting");
  w.state = "awake";
  await expect(page.getByRole("heading", { name: "In all your plans" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(STARTING)).toHaveCount(0);
});

test("a comparison whose wake is refused says so and still shows each plan's own values", async ({ page }) => {
  await world(page, { state: "awake" });
  await page.route("**/api/compare", (r) =>
    r.fulfill({ status: 503, json: { error: { code: "DEPENDENCY_UNAVAILABLE", message: "x" }, state: "unavailable" } }),
  );
  await choose(page);
  await expect(page.getByLabel(CONSENT)).toBeVisible();
  await readButton(page).click();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(line(page, UNAVAILABLE)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByText("Check page 1").first()).toBeVisible();
  await shoot(page, "7-comparison-unavailable");
});
