import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** "Try a sample plan" on the live landing (owner order 2026-12-04, demo-first). The
 *  server side (template, sessions, deletion) is proven on the local stack by
 *  tests/integration/sample-session.db.test.ts; here /api/sample is mocked with invented
 *  documents: the landing asks nothing of the server before the click; the button opens the
 *  results at once; with no sample seeded (or any refusal) it says so in plain words. */

const CATS = [{ key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself first." }];
const DOCS = [
  {
    documentId: "doc-1",
    filename: "acme-plan-a.pdf",
    pages: 2,
    facts: [{ id: "a1", label: "Deductible", column: "", state: "couldnt_confirm", quote: "$250 in-network", page: 1, categoryKey: "ded", value: null }],
    openItems: [],
    categories: CATS,
    categorySearch: {},
  },
  {
    documentId: "doc-2",
    filename: "acme-plan-b.pdf",
    pages: 2,
    facts: [{ id: "b1", label: "Deductible", column: "", state: "couldnt_confirm", quote: "$500 out-of-network", page: 1, categoryKey: "ded", value: null }],
    openItems: [],
    categories: CATS,
    categorySearch: {},
  },
];

async function mockSample(page: Page, post: { status: number; json: unknown }) {
  let posts = 0;
  let others = 0;
  await mockCompare(page, DOCS);
  await page.route("**/api/sample", (r) => {
    if (r.request().method() !== "POST") others++;
    else posts++;
    return r.fulfill(post);
  });
  return { posts: () => posts, others: () => others };
}

const NOT_SEEDED = {
  status: 404,
  json: { error: { code: "NOT_FOUND", message: "The sample comparison isn't available right now.", retryable: false, requestId: "r" } },
};

const BUTTON = { name: "Try a sample plan" };

test("the landing asks nothing before the click; with no sample seeded the click says so plainly", async ({ page }) => {
  const calls = await mockSample(page, NOT_SEEDED);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Compare my documents" })).toBeVisible();
  expect(calls.posts() + calls.others()).toBe(0);
  await page.getByRole("button", BUTTON).click();
  await expect(page.getByRole("status").filter({ hasText: "The sample comparison isn't available right now." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Understand and compare US health plans (Summary of Benefits and Coverage)." })).toBeVisible();
  expect(calls.posts()).toBe(1);
  expect(calls.others()).toBe(0);
});

test("the sample opens the results at once, as the visitor's own session", async ({ page }) => {
  const calls = await mockSample(page, {
    status: 201,
    json: { sessionId: "sess-sample-1", documents: DOCS.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })), engine: { documents: DOCS } },
  });
  await page.goto("/");
  await page.getByRole("button", BUTTON).click();
  await expect(page.getByText("$250 in-network").first()).toBeVisible();
  await expect(page.getByText("$500 out-of-network").first()).toBeVisible();
  expect(calls.posts()).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("insurance-simplified:v2-session"))).toBe("sess-sample-1");
});

test("the sample opens with three needs on: the match score shows at once, with what it is based on (owner 2026-12-04)", async ({ page }) => {
  await mockSample(page, {
    status: 201,
    json: { sessionId: "sess-sample-2", documents: DOCS.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })), engine: { documents: DOCS } },
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", BUTTON).click();
  // both plans' needs are only couldn't confirm here: each gauge shows "—", never 0% (owner 2026-12-05)
  await expect(page.getByRole("img", { name: "No match score: not enough checked info" })).toHaveCount(2);
  await expect(page.getByText("Not enough checked info to score")).toHaveCount(2);
  await expect(page.getByRole("img", { name: /percent match/ })).toHaveCount(0);
  await expect(page.getByText("Set what matters to you to see a match score.")).toHaveCount(0);
  const line = page.getByText("Based on: yearly max, deductible and evacuation ·");
  await expect(line).toBeVisible();
  const sidebar = page.getByRole("complementary", { name: "Documents and needs" });
  for (const [n, on] of [
    ["Yearly max at most", true],
    ["ER with no per-visit cap", false],
    ["Condition I had before covered", false],
    ["Deductible per year at most", true],
    ["Evacuation at least", true],
  ] as const)
    await expect(sidebar.getByRole("checkbox", { name: n })).toBeChecked({ checked: on });
  // Edit opens the needs editor (the sidebar), here after it was closed
  await page.getByRole("button", { name: "Close sidebar" }).click();
  await expect(sidebar).toHaveCount(0);
  await line.getByRole("button", { name: "Edit" }).click();
  await expect(sidebar.getByRole("checkbox", { name: "Yearly max at most" })).toBeVisible();
  // a reload of the sample keeps its score
  await page.route("**/api/results/sess-sample-2", (r) =>
    r.fulfill({ status: 200, json: { engine: { documents: DOCS } } }),
  );
  await page.reload();
  await expect(page.getByRole("img", { name: "No match score: not enough checked info" })).toHaveCount(2);
  await expect(page.getByText("Based on: yearly max, deductible and evacuation ·")).toBeVisible();
});

test("a failing sample (server error) is a plain message too, and can be tried again", async ({ page }) => {
  const calls = await mockSample(page, { status: 503, json: {} });
  await page.goto("/");
  await page.getByRole("button", BUTTON).click();
  await expect(page.getByRole("status").filter({ hasText: "The sample comparison isn't available right now." })).toBeVisible();
  await page.getByRole("button", BUTTON).click();
  await expect.poll(calls.posts).toBe(2);
});

for (const [name, width] of [["desktop", 1440], ["phone", 390]] as const)
  test(`the home page says who it is for, offers the sample and links to the accuracy page (${name}, owner 2026-12-20)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Understand and compare US health plans (Summary of Benefits and Coverage).");
    await expect(page.getByRole("button", BUTTON)).toBeVisible();
    await expect(page.getByText("the sample compares two public plans from the same employer")).toBeVisible();
    await expect(page.locator("main, [data-demo-root]").getByRole("link", { name: "How accurate is this?" }).first()).toHaveAttribute("href", "/accuracy");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

test("/demo never offers the sample", async ({ page }) => {
  await mockSample(page, { status: 500, json: {} });
  await page.goto("/demo");
  await expect(page.getByRole("button", { name: "Compare my documents" })).toBeVisible();
  await expect(page.getByRole("button", BUTTON)).toHaveCount(0);
});
