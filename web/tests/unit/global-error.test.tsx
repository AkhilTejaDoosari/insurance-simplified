import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
(globalThis as Record<string, unknown>).React ??= React;

import GlobalError from "@/app/global-error";

it("a page that cannot start says it is our failure and what to do, with no technical text", () => {
  const html = renderToStaticMarkup(<GlobalError />);
  expect(html).toContain("Something went wrong on our side");
  expect(html).toContain("Load again");
  expect(html).not.toMatch(/exception|console|chunk/i);
});
