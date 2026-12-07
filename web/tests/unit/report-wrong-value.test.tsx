import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import { Cell, DemoContext, type DemoActions } from "@/app/demo/components/shared";
import { loadDemoBundle } from "@/app/demo/lib/demo-adapter";
import { demoModel } from "@/app/demo/lib/demo-logic";

/** "Report a wrong value" (sprint item 8): a button under each fact on a live session's
 *  results; the demo (no session) has none. The click flow: tests/e2e/live.spec.ts. */
const M = demoModel(loadDemoBundle());
const id = Object.keys(M.PLANS)[0];
const k = Object.keys(M.CAT).find((key) => M.F(id, key))!;

function render(report?: DemoActions["report"]): string {
  const actions: DemoActions = { M, openSource: vi.fn(), openPdf: vi.fn(), pdfUrl: () => "", pdfNote: "", report };
  return renderToStaticMarkup(
    React.createElement(DemoContext.Provider, { value: actions }, React.createElement(Cell, { id, k })),
  );
}

describe("Report a wrong value", () => {
  it("shows the button under a fact when the session can take reports", () => {
    expect(render(vi.fn(async () => true))).toContain("Report a wrong value");
  });
  it("the demo, with no session, shows none", () => {
    expect(render()).not.toContain("Report a wrong value");
  });
});
