import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockCompare } from "./compare-mock";
import { confirmSavedEngineDocuments, tableFromEngineDocuments } from "@/app/lib/engine/read-back";
import { answerChat, replyText } from "@/app/lib/chat/answer";
import { buildReportPdf } from "@/app/lib/report/pdf";
import type { V2Document, V2Fact } from "@/app/lib/engine/client";

/**
 * Work order step 4 (owner 2026-12-11): a verified value is shown with its conditions on the
 * card and the comparison cell, in chat and in the export; the "Found, not fully confirmed"
 * and "Two different values, pages X and Y" slots show only with their flags on. Upload,
 * extract, compare and chat are mocked in the browser, but every mocked body is built here
 * by the app's own code (read-back gate, chat router, export builder) from one invented
 * plan pair - no real document. LANEE_SHOTS=<dir> also saves review screenshots.
 */

const SHOTS = process.env.LANEE_SHOTS;
const amount = (n: string, basis: string) =>
  ({ kind: "amount", number: n, currency: "USD", text: null, basis, year_kind: basis === "per_year" ? "policy" : null, counts_toward_deductible: null }) as V2Fact["value"];
const vf = (o: Partial<V2Fact> & Pick<V2Fact, "id" | "label" | "quote" | "page">): V2Fact => ({ column: "", state: "verified", categoryKey: null, value: null, ...o });
const CATS = [
  { key: "ded", name: "Deductible", tier: 1, order: 1, explain: "The amount you pay yourself before the plan starts paying its share." },
  { key: "spec", name: "Specialist visit", tier: 1, order: 2, explain: "Seeing a specialist." },
  { key: "pt", name: "Physical therapy", tier: 2, order: 3, explain: "Rehabilitation." },
  { key: "er", name: "ER visit", tier: 1, order: 4, explain: "Emergency room care." },
  { key: "uc", name: "Urgent care", tier: 1, order: 5, explain: "Care that can't wait for an appointment." },
];
const PAGES: Record<string, string[]> = {
  d1: [
    "Maple Student Health Plan",
    "Deductible $500 per Policy Year\nSpecialist visit $40 copay per visit\nPrior authorization is required for specialist visits.\nPhysical therapy $25 copay per visit\nPhysical therapy is limited to 20 visits per Policy Year.\nUrgent care $50 copay or $75 copay\nEmergency room $150 copay per visit",
    "Emergency room $250 copay per visit",
  ],
  d2: [
    "Birch Travel Medical",
    "Deductible $250 per Period of Coverage\nSpecialist visit $60 copay per visit\nPhysical therapy $30 copay per visit, limited to 10 visits\nUrgent care $45 copay per visit",
  ],
};
const SAVED: V2Document[] = [
  {
    documentId: "d1",
    filename: "maple-student-health.pdf",
    pages: 3,
    facts: [
      vf({ id: "a1", label: "Deductible", quote: "$500 per Policy Year", page: 2, categoryKey: "ded", value: amount("500", "per_year") }),
      vf({ id: "a2", label: "Specialist visit", quote: "$40 copay per visit", page: 2, categoryKey: "spec", value: amount("40", "per_visit"), conditions: ["Prior authorization is required for specialist visits"] }),
      vf({ id: "a3", label: "Physical therapy", quote: "$25 copay per visit", page: 2, categoryKey: "pt", value: amount("25", "per_visit"), conditions: ["limited to 20 visits per Policy Year"] }),
      vf({ id: "a4", label: "Urgent care", quote: "$50 copay or $75 copay", page: 2, categoryKey: "uc", state: "couldnt_confirm" }),
      vf({ id: "a5", label: "Emergency room", quote: "$150 copay per visit", page: 2, categoryKey: "er", state: "conflicting", conflictPages: [2, 3] }),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
    checksIncomplete: false,
  },
  {
    documentId: "d2",
    filename: "birch-travel-medical.pdf",
    pages: 2,
    facts: [
      vf({ id: "b1", label: "Deductible", quote: "$250 per Period of Coverage", page: 2, categoryKey: "ded", value: amount("250", "per_period_of_coverage") }),
      // a stored condition the page does not print: couldn't confirm (D-104)
      vf({ id: "b2", label: "Specialist visit", quote: "$60 copay per visit", page: 2, categoryKey: "spec", value: amount("60", "per_visit"), conditions: ["Referral required"] }),
      vf({ id: "b3", label: "Physical therapy", quote: "$30 copay per visit, limited to 10 visits", page: 2, categoryKey: "pt", value: amount("30", "per_visit"), conditions: ["limited to 10 visits"] }),
      vf({ id: "b4", label: "Urgent care", quote: "$45 copay per visit", page: 2, categoryKey: "uc", value: amount("45", "per_visit") }),
    ],
    openItems: [],
    categories: CATS,
    categorySearch: {},
    checksIncomplete: false,
  },
];
const SESSION = SAVED.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages, pages: PAGES[d.documentId] }));
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

/** The documents the server sends (the read-back gate), with the display flags as given. */
function served(flagsOn: boolean): V2Document[] {
  const keys = ["DISPLAY_FOUND_NOT_CONFIRMED", "DISPLAY_CONFLICT_PAGES"];
  const before = keys.map((k) => process.env[k]);
  for (const k of keys) process.env[k] = flagsOn ? "1" : "";
  try {
    return confirmSavedEngineDocuments(SAVED, SESSION);
  } finally {
    keys.forEach((k, i) => (before[i] === undefined ? delete process.env[k] : (process.env[k] = before[i])));
  }
}

async function open(page: Page, docs: V2Document[]) {
  await page.route("**/api/upload-options", (r) => r.fulfill({ status: 200, json: { cloudUploads: true } }));
  await page.route("**/api/upload", (r) =>
    r.fulfill({ status: 201, json: { sessionId: "s1", documents: SAVED.map((d) => ({ documentId: d.documentId, filename: d.filename, pageCount: d.pages })) } }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: docs } } }));
  await mockCompare(page, docs as never);
  await page.route("**/api/chat", async (r) => {
    const { question, planIds } = r.request().postDataJSON() as { question: string; planIds: string[] };
    const reply = answerChat({ question, documents: docs, pages: PAGES, planIds });
    await r.fulfill({
      status: 200,
      json: {
        schemaVersion: "v2", route: reply.route, tag: reply.tag, text: replyText(reply), lines: reply.lines,
        planIds: reply.planIds, factIds: reply.factIds,
        citations: reply.citations.map((c, i) => ({ ...c, evidenceId: `ev-${String(i).padStart(16, "0")}` })),
        assumptions: reply.assumptions,
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles(SAVED.map((d) => ({ name: d.filename, mimeType: "application/pdf", buffer: PDF })));
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
}

async function shoot(page: Page, name: string, locator?: ReturnType<Page["locator"]>) {
  if (!SHOTS) return;
  for (const [tag, size] of [["desktop-1440", { width: 1440, height: 900 }], ["phone-390", { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size);
    if (locator) await locator.screenshot({ path: join(SHOTS, `${name}-${tag}.png`) });
    else await page.screenshot({ path: join(SHOTS, `${name}-${tag}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.use({ viewport: { width: 1440, height: 900 } });

for (const flagsOn of [false, true]) {
  const tag = flagsOn ? "flags-on" : "flags-off";
  test(`card, comparison and chat show a verified value with its conditions (${tag})`, async ({ page }) => {
    const docs = served(flagsOn);
    await open(page, docs);
    const all = page.locator("table").first();
    const spec = all.getByRole("row", { name: /^Specialist visit/ });
    await expect(spec).toContainText("$40 per visit");
    await expect(spec).toContainText("Conditions: Prior authorization is required for specialist visits");
    const pt = all.getByRole("row", { name: /^Physical therapy/ });
    await expect(pt).toContainText("Conditions: limited to 20 visits per Policy Year");
    // a condition already in the printed words is not listed twice
    await expect(pt).not.toContainText("Conditions: limited to 10 visits");
    if (flagsOn) {
      await expect(all.getByText("Found, not fully confirmed").first()).toBeVisible();
      await expect(all.getByText("A condition read with this value isn't printed on page 2.")).toBeVisible();
      await expect(page.getByText("Two different values, pages 2 and 3")).toBeVisible();
    } else {
      await expect(page.getByText("Found, not fully confirmed")).toHaveCount(0);
      await expect(page.getByText(/Two different values/)).toHaveCount(0);
    }
    await shoot(page, `results-${tag}`);

    const chat = page.getByRole("complementary", { name: "Ask about your plans" });
    await chat.getByLabel("Your question").fill("How much is a specialist visit?");
    await chat.getByRole("button", { name: "Ask" }).click();
    await expect(chat.getByText(/conditions: Prior authorization is required for specialist visits/)).toBeVisible();
    await shoot(page, `chat-${tag}`, chat);
  });
}

test("one plan's own card shows a verified value with its conditions", async ({ page }) => {
  const docs = served(false).filter((d) => d.documentId === "d1");
  await page.route("**/api/upload-options", (r) => r.fulfill({ status: 200, json: { cloudUploads: true } }));
  await page.route("**/api/upload", (r) =>
    r.fulfill({ status: 201, json: { sessionId: "s1", documents: [{ documentId: "d1", filename: SAVED[0].filename, pageCount: 3 }] } }),
  );
  await page.route("**/api/extract", (r) => r.fulfill({ status: 200, json: { engine: { documents: docs } } }));
  await mockCompare(page, docs as never);
  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles([{ name: SAVED[0].filename, mimeType: "application/pdf", buffer: PDF }]);
  await page.getByRole("button", { name: "Read my documents" }).click();
  await page.getByRole("button", { name: "See results" }).click();
  await expect(page.getByText("Conditions: Prior authorization is required for specialist visits")).toBeVisible();
  await shoot(page, "card-one-plan-flags-off");
});

test("the export lists a verified value's conditions next to it", async ({ page }) => {
  const docs = served(false);
  const pdf = await buildReportPdf({
    table: tableFromEngineDocuments(SESSION, docs),
    userContext: {},
    selection: { planIds: ["d1", "d2"], tiers: {}, legacyTiersByDocument: {} },
    contacts: [],
  } as never);
  // render the report with the app's own pdf.js (no real document, no network)
  const lib = join(process.cwd(), "node_modules/pdfjs-dist/build");
  await page.route("http://report.test/**", (r) => {
    const name = new URL(r.request().url()).pathname.slice(1);
    if (name === "report.pdf") return r.fulfill({ body: Buffer.from(pdf), contentType: "application/pdf" });
    if (name.endsWith(".mjs")) return r.fulfill({ body: readFileSync(join(lib, name)), contentType: "text/javascript" });
    return r.fulfill({
      contentType: "text/html",
      body: `<!doctype html><body style="margin:0;background:#fff"><div id="out"></div><script type="module">
        import * as pdfjs from "/pdf.mjs";
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
        const doc = await pdfjs.getDocument({ url: "/report.pdf" }).promise;
        let text = "";
        for (let i = 1; i <= doc.numPages; i++) {
          const p = await doc.getPage(i);
          const v = p.getViewport({ scale: 1.5 });
          const c = document.createElement("canvas");
          c.width = v.width; c.height = v.height; c.style.display = "block"; c.style.borderBottom = "1px solid #ccc";
          document.getElementById("out").append(c);
          await p.render({ canvas: c, canvasContext: c.getContext("2d"), viewport: v }).promise;
          text += (await p.getTextContent()).items.map((x) => x.str).join(" ") + " ";
        }
        document.body.dataset.text = text; document.body.dataset.done = "1";
      </script></body>`,
    });
  });
  await page.goto("http://report.test/index.html");
  await expect(page.locator("body[data-done='1']")).toHaveCount(1, { timeout: 30000 });
  const text = ((await page.locator("body").getAttribute("data-text")) ?? "").replace(/\s+/g, " ");
  expect(text).toContain("$40 copay per visit");
  expect(text).toContain("Conditions: Prior authorization is required for specialist visits");
  expect(text).toContain("Conditions: limited to 20 visits per Policy Year");
  if (SHOTS) {
    await page.setViewportSize({ width: 1000, height: 1300 });
    await page.screenshot({ path: join(SHOTS, "export-flags-off-desktop.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(SHOTS, "export-flags-off-phone-390.png"), fullPage: false });
  }
});
