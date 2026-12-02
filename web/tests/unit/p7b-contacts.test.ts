/**
 * P7b-2: the contacts card from the engine's contacts (D-070) - grouped by value, every
 * contact linked to the page that prints it, re-checked against the pages before a reload
 * shows it, and the email drafts addressed to an email address the document prints.
 * Invented contacts only (555 numbers, .example addresses).
 */
import React, { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { toV2Documents, type V2Contact, type V2Document } from "@/app/lib/engine/client";
import { confirmSavedEngineDocuments } from "@/app/lib/engine/read-back";
import { bundleFromEngine, groupContacts } from "@/app/demo/lib/demo-adapter";
import { demoModel, initialNeeds } from "@/app/demo/lib/demo-logic";
import { ResultsMain } from "@/app/demo/components/ResultsMain";
import { DemoContext } from "@/app/demo/components/shared";
import type { SessionDocument } from "@/app/lib/session";

(globalThis as { React?: typeof React }).React ??= React;

const SHA = "c".repeat(64);
const ev = (page: number) => ({ document_sha256: SHA, page, value_span: { start: 0, end: 5 } });
const extraction = (contacts: unknown) =>
  ({
    document_sha256: SHA,
    pages: 4,
    parser: { name: "made-up", version: "t" },
    facts: [],
    ...(contacts === undefined ? {} : { contacts }),
  }) as never;
const sessionDoc = { documentId: "d1", filename: "made-up.pdf", pageCount: 4 } as SessionDocument;

describe("toV2Documents carries the engine's contacts (D-070)", () => {
  it("each contact with the pages its evidence names", () => {
    const [d] = toV2Documents(
      [sessionDoc],
      new Map([
        [
          "d1",
          extraction([
            { plan_family_id: "f", kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purpose_label: "Call Member Services at 1-800-555-0199.", evidence: [ev(2), ev(4), ev(2)] },
            { plan_family_id: "f", kind: "email", value: "help@plan.example", purpose: "claims", purpose_label: null, evidence: [ev(9)] },
          ]),
        ],
      ]),
    );
    expect(d.contacts).toEqual([
      { kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purposeLabel: "Call Member Services at 1-800-555-0199.", pages: [2, 4] },
    ]); // a page outside the document is no evidence: that contact is not carried
  });

  it("an empty list says contacts were read; results before P5 carry none", () => {
    const [read] = toV2Documents([sessionDoc], new Map([["d1", extraction([])]]));
    const [old] = toV2Documents([sessionDoc], new Map([["d1", extraction(undefined)]]));
    expect(read.contacts).toEqual([]);
    expect(old).not.toHaveProperty("contacts");
  });
});

const PAGES = [
  "Made-Up Plan",
  "Call Member Services at 1-800-555-0199. Email help@plan.example for claims.",
  "Claims: (800) 555-0199",
  "Nothing here",
];
const saved = (contacts: V2Contact[]): V2Document => ({
  documentId: "d1",
  filename: "made-up.pdf",
  pages: 4,
  facts: [],
  openItems: [],
  categories: [],
  categorySearch: {},
  checksIncomplete: false,
  contacts,
});

describe("saved contacts are re-checked against the pages before they are shown again", () => {
  const confirm = (c: V2Contact[]) =>
    confirmSavedEngineDocuments([saved(c)], [{ documentId: "d1", pages: PAGES }])[0].contacts;

  it("keeps a contact on the pages that print it, with its printed sentence", () => {
    const c: V2Contact = { kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purposeLabel: "Call Member Services at 1-800-555-0199.", pages: [2] };
    expect(confirm([c])).toEqual([c]);
  });

  it("drops a page that doesn't print the value; no page left: the contact is not shown", () => {
    expect(
      confirm([{ kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purposeLabel: null, pages: [2, 4] }]),
    ).toEqual([{ kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purposeLabel: null, pages: [2] }]);
    expect(confirm([{ kind: "phone", value: "1-800-555-0123", purpose: "claims", purposeLabel: null, pages: [2] }])).toEqual([]);
    expect(confirm([{ kind: "phone", value: "1-800-555-0199", purpose: "claims", purposeLabel: null, pages: [7] }])).toEqual([]);
  });

  it("an edited sentence is dropped; an unknown kind or purpose is never shown", () => {
    expect(
      confirm([{ kind: "email", value: "help@plan.example", purpose: "claims", purposeLabel: "Email us any time, we answer in an hour.", pages: [2] }]),
    ).toEqual([{ kind: "email", value: "help@plan.example", purpose: "claims", purposeLabel: null, pages: [2] }]);
    expect(confirm([{ kind: "fax" as never, value: "1-800-555-0199", purpose: "claims", purposeLabel: null, pages: [2] }])).toEqual([]);
    expect(confirm([{ kind: "phone", value: "1-800-555-0199", purpose: "sales" as never, purposeLabel: null, pages: [2] }])).toEqual([]);
  });
});

describe("the contacts card", () => {
  const phoneCs: V2Contact = { kind: "phone", value: "1-800-555-0199", purpose: "customer_service", purposeLabel: "Call Member Services at 1-800-555-0199.", pages: [2] };
  const phoneClaims: V2Contact = { kind: "phone", value: "(800) 555-0199", purpose: "claims", purposeLabel: "Claims: (800) 555-0199", pages: [3] };
  const emailClaims: V2Contact = { kind: "email", value: "claims@plan.example", purpose: "claims", purposeLabel: null, pages: [2] };
  const emailCs: V2Contact = { kind: "email", value: "help@plan.example", purpose: "customer_service", purposeLabel: null, pages: [2] };

  it("groups one value printed in several places, with every purpose and page", () => {
    expect(groupContacts([phoneCs, phoneClaims])).toEqual([
      {
        kind: "phone",
        value: "1-800-555-0199",
        purposes: [
          { purpose: "customer_service", label: "Call Member Services at 1-800-555-0199." },
          { purpose: "claims", label: "Claims: (800) 555-0199" },
        ],
        pages: [2, 3],
      },
    ]);
  });

  const card = (contacts: V2Contact[] | undefined) => {
    const doc = { ...saved(contacts ?? []), ...(contacts ? {} : { contacts: undefined }) };
    const M = demoModel(bundleFromEngine([doc]));
    return { M, card: M.contactCards(["d1"])[0] };
  };

  it("the email drafts go to an email address the document prints - customer service first", () => {
    const { card: c } = card([emailClaims, emailCs, phoneCs]);
    expect(c.email).toBe("help@plan.example");
    expect(c.contactsRead).toBe(true);
    const { card: none } = card([phoneCs]);
    expect(none.email).toBeNull();
    expect(card(undefined).card.contactsRead).toBe(false);
  });

  const render = (contacts: V2Contact[] | undefined) => {
    const { M } = card(contacts);
    const value = { M, openSource: () => undefined, openPdf: () => undefined, pdfUrl: () => "", pdfNote: "" };
    const html = renderToStaticMarkup(
      createElement(
        DemoContext.Provider,
        { value },
        createElement(ResultsMain, {
          ids: ["d1"],
          needs: initialNeeds(),
          cut: 3,
          swipe: false,
          animateGauges: false,
          filterRef: createRef<HTMLDivElement>(),
          onShowEverything: () => undefined,
          onMove: () => undefined,
          onOpenSidebar: () => undefined,
          liveDrafts: true,
        }),
      ),
    );
    return {
      html,
      text: html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " "),
    };
  };

  it("one line per value: kind, purposes, the value, the document's sentence and a link to each page", () => {
    const { html, text } = render([phoneCs, phoneClaims, emailCs]);
    expect(text).toContain("Phone · Customer service, Claims: 1-800-555-0199");
    expect(text).toContain("In the document: Call Member Services at 1-800-555-0199.");
    expect(text).toContain("Email · Customer service: help@plan.example");
    expect(text).toMatch(/1-800-555-0199 In the document: [^]*? Page 2 Page 3 /);
    expect(text).toContain("The drafts are addressed to help@plan.example, as printed in this document.");
    expect(html).toContain('href="mailto:help@plan.example?subject=');
  });

  it("says plainly when the document prints no email address, or no contact at all", () => {
    expect(render([phoneCs]).text).toContain("This document prints no email address we could confirm.");
    expect(render([]).text).toContain("We found no contact details printed in this document.");
    expect(render([phoneCs]).html).toContain('href="mailto:?subject=');
  });
});
