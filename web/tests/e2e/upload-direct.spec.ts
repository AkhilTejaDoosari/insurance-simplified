import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";

/** Owner §4 #68: in a real browser, a set over the form limit (4 MB; a Vercel function takes a
 *  request body of at most 4.5 MB) never goes to POST /api/upload as a form: "start" (JSON),
 *  one PUT straight to the local Supabase Storage upload URL (cross-origin, no cookie), then
 *  "finish" (JSON, 201). Needs the LOCAL stack (scripts/e2e-local-supabase.sh); SKIPPED
 *  otherwise. The PDF is invented (pdf-lib, a text page plus incompressible padding). The
 *  read after the upload is not part of this test (/api/extract is answered 503). The owner's
 *  11.4 MB public brochure f649df runs from REAL_PDFS_DIR only (never in git); SKIPPED without it. */

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.SUPABASE_URL ?? "");

async function largePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  for (let i = 0; i < 14; i++)
    page.drawText(`Made-Up Large Plan. Annual deductible $500 per policy year. Line ${i + 1}.`, { x: 40, y: 740 - i * 20, size: 11, font });
  await doc.attach(randomBytes(5 * 1024 * 1024), "padding.bin", { mimeType: "application/octet-stream" });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

test.skip(!LOCAL, "needs the local Supabase stack (scripts/e2e-local-supabase.sh)");

async function uploadDirect(page: Page, name: string, pdf: Buffer) {
  expect(pdf.byteLength).toBeGreaterThan(4.5 * 1024 * 1024);
  const uploads: { contentType: string; step?: string }[] = [];
  const puts: { url: string; status: number; cookie: boolean }[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/upload" && r.method() === "POST") {
      const contentType = r.headers()["content-type"] ?? "";
      uploads.push({ contentType, step: contentType.startsWith("application/json") ? r.postDataJSON()?.step : undefined });
    }
  });
  page.on("response", async (res) => {
    const r = res.request();
    if (r.method() === "PUT" && r.url().startsWith(process.env.SUPABASE_URL!.replace(/\/$/, "")))
      puts.push({ url: r.url(), status: res.status(), cookie: "cookie" in (await r.allHeaders()) });
  });
  const finish = page.waitForResponse((res) => res.url().endsWith("/api/upload") && res.request().postDataJSON()?.step === "finish", { timeout: 120_000 });
  await page.route("**/api/extract", (r) => r.fulfill({ status: 503, json: { error: { message: "Reader off in this test." } } }));

  await page.goto("/");
  await page.getByRole("button", { name: "Compare my documents" }).click();
  await page.getByLabel("Choose plan PDFs").setInputFiles([{ name, mimeType: "application/pdf", buffer: pdf }]);
  await page.getByRole("button", { name: "Read my documents" }).click();

  const done = await finish;
  expect(done.status()).toBe(201);
  const { documents } = (await done.json()) as { documents: { documentId: string; filename: string; pageCount: number }[] };
  expect(uploads).toEqual([
    { contentType: "application/json", step: "start" },
    { contentType: "application/json", step: "finish" },
  ]);
  expect(puts).toHaveLength(1);
  expect(puts[0].status).toBe(200);
  expect(puts[0].url).toContain("/storage/v1/object/upload/sign/");
  expect(puts[0].cookie).toBe(false);
  await expect(page.getByText("Reader off in this test.")).toBeVisible();
  return documents;
}

test("a set over 4 MB goes straight to Storage, never as one form", async ({ page }) => {
  const documents = await uploadDirect(page, "large-made-up-plan.pdf", await largePdf());
  expect(documents).toEqual([{ documentId: "doc-1", filename: "large-made-up-plan.pdf", pageCount: 1 }]);
});

/** The owner's 11.4 MB public brochure (f649df), from REAL_PDFS_DIR only. */
function findF649df(): string | null {
  const root = process.env.REAL_PDFS_DIR;
  if (!root) return null;
  const walk = (dir: string): string | null => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) {
        const hit = walk(p);
        if (hit) return hit;
      } else if (n.startsWith("f649df") && n.endsWith(".pdf")) return p;
    }
    return null;
  };
  return walk(root);
}

test("f649df (11.4 MB) goes straight to Storage in the browser", async ({ page }) => {
  const path = findF649df();
  test.skip(!path, "REAL_PDFS_DIR does not hold f649df");
  test.setTimeout(180_000);
  const documents = await uploadDirect(page, "brochure.pdf", readFileSync(path!));
  expect(documents).toHaveLength(1);
  expect(documents[0].pageCount).toBeGreaterThan(0);
});
