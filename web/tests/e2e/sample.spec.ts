import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";

/** "Try a sample comparison" on the live landing (owner order 2026-12-04, demo-first). The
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

const BUTTON = { name: "Try a sample comparison" };

test("the landing asks nothing before the click; with no sample seeded the click says so plainly", async ({ page }) => {
  const calls = await mockSample(page, NOT_SEEDED);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Compare my documents" })).toBeVisible();
  expect(calls.posts() + calls.others()).toBe(0);
  await page.getByRole("button", BUTTON).click();
  await expect(page.getByRole("status").filter({ hasText: "The sample comparison isn't available right now." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your insurance fine print, in plain words." })).toBeVisible();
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

test("a failing sample (server error) is a plain message too, and can be tried again", async ({ page }) => {
  const calls = await mockSample(page, { status: 503, json: {} });
  await page.goto("/");
  await page.getByRole("button", BUTTON).click();
  await expect(page.getByRole("status").filter({ hasText: "The sample comparison isn't available right now." })).toBeVisible();
  await page.getByRole("button", BUTTON).click();
  await expect.poll(calls.posts).toBe(2);
});

test("/demo never offers the sample", async ({ page }) => {
  await mockSample(page, { status: 500, json: {} });
  await page.goto("/demo");
  await expect(page.getByRole("button", { name: "Compare my documents" })).toBeVisible();
  await expect(page.getByRole("button", BUTTON)).toHaveCount(0);
});
