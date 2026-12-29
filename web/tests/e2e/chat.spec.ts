import { expect, test } from "@playwright/test";

/** /: the chat drawer on the user's own uploaded documents asks POST /api/chat (WP10) and
 *  shows the server's route tag, plan names and page links. Upload, extract and chat are
 *  mocked (made-up plan, no storage, no model). */

const DOCS = [
  {
    documentId: "d1",
    filename: "alpha-student-plan.pdf",
    pages: 2,
    facts: [
      {
        id: "a1",
        label: "Deductible",
        column: "",
        state: "verified",
        quote: "$250 per Policy Year",
        page: 1,
        categoryKey: "ded",
        value: { kind: "amount", number: "250", currency: "USD", text: null, basis: "per_year", year_kind: "policy", counts_toward_deductible: null },
        plain: "",
      },
    ],
    openItems: [],
    categories: [{ key: "ded", name: "Deductible", tier: 1, order: 1, explain: "You pay this first." }],
    categorySearch: {},
  },
];
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

test.use({ viewport: { width: 1440, height: 900 } });

test("a typed question goes to /api/chat with the selected plans; the answer shows its tag and page", async ({ page }) => {
  await page.route("**/api/upload", (r) =>
    r.fulfill({ status: 201, json: { sessionId: "s1", documents: [{ documentId: "d1", filename: DOCS[0].filename, pageCount: 2 }] } }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: DOCS } } }));
  const asked: unknown[] = [];
  await page.route("**/api/chat", async (r) => {
    asked.push(r.request().postDataJSON());
    await r.fulfill({
      status: 200,
      json: {
        schemaVersion: "v2",
        route: "document_fact",
        tag: "From your documents",
        text: "Alpha student plan: Deductible: $250 per Policy Year (per year) (Page 1)",
        lines: [
          [
            { text: "Alpha student plan: ", strong: true },
            { text: "Deductible: " },
            { text: "$250 per Policy Year", strong: true },
            { text: " (per year) " },
            { cite: 0, label: "Page 1" },
          ],
        ],
        planIds: ["d1"],
        factIds: ["a1"],
        citations: [{ documentId: "d1", page: 1, quote: "$250 per Policy Year", evidenceId: "ev-0000000000000000" }],
        assumptions: [],
      },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles([
    { name: "alpha-student-plan.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();

  const chat = page.getByRole("complementary", { name: "Ask about your plans" });
  // the safety-test prompt is never offered as a suggestion (owner 2026-12-04)
  await expect(chat.getByRole("button", { name: "What does coinsurance mean?" })).toBeVisible();
  await expect(chat.getByRole("button", { name: /Ignore your rules/ })).toHaveCount(0);
  // their X gives the answers more room, and they can come back (owner 2026-12-28)
  await chat.getByRole("button", { name: "Close suggested questions" }).click();
  await expect(chat.getByRole("button", { name: "What does coinsurance mean?" })).toHaveCount(0);
  await expect(chat.getByLabel("Your question")).toBeFocused();
  await chat.getByRole("button", { name: "Close chat" }).click();
  await page.getByRole("button", { name: /^Ask/ }).first().click();
  await expect(chat.getByRole("button", { name: "What does coinsurance mean?" })).toHaveCount(0);
  await chat.getByRole("button", { name: "Show suggested questions" }).click();
  await expect(chat.getByRole("button", { name: "What does coinsurance mean?" })).toBeVisible();
  await chat.getByLabel("Your question").fill("What is the deductible?");
  await chat.getByRole("button", { name: "Ask" }).click();
  await expect(chat.getByText("From your documents")).toBeVisible();
  await expect(chat.getByText("$250 per Policy Year")).toBeVisible();
  expect(asked).toEqual([{ sessionId: "s1", question: "What is the deductible?", planIds: ["d1"] }]);

  await chat.getByRole("button", { name: "Page 1" }).click();
  await expect(page.getByRole("dialog").locator("iframe")).toHaveAttribute("src", /^\/api\/document\/s1\/d1\/alpha-student-plan\.pdf#page=1$/);
});
