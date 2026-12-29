"use client";

import { createContext, useContext, useId, useState } from "react";
import { CircleAlert, CircleCheck, CircleDashed, CircleX, FileText, Flag, TriangleAlert, type LucideIcon } from "lucide-react";
import s from "../demo.module.css";
import type { DemoState } from "../lib/demo-adapter";
import type { EvidenceBox } from "@/app/lib/pdf/evidence-box";
import { LB, PROOF, type DemoModel } from "../lib/demo-logic";
import { glossaryPieces } from "@/app/lib/glossary";
import { cardConditions, conflictText } from "@/app/lib/engine/shown-claim";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export interface DemoActions {
  M: DemoModel;
  /** Open the PDF viewer at a fact's page. */
  openSource: (planId: string, key: string, opener: HTMLElement | null) => void;
  /** Open the PDF viewer at a document page; `about` names what the user opened and what
   *  to look for there (a comparison cell), with the engine's stored box of the printed
   *  words when it sent one. */
  openPdf: (
    docId: string,
    page: number,
    opener: HTMLElement | null,
    about?: { title: string; look: string | null; box?: EvidenceBox },
  ) => void;
  /** URL of a document's PDF at a page (demo PDF, or the session's own document). */
  pdfUrl: (docId: string, page: number) => string;
  /** Said under the viewer title: what this PDF is. */
  pdfNote: string;
  /** "Report a wrong value" (live sessions only): records that the user marked one fact
   *  wrong (counts only, deleted with the session). Absent: no button. */
  report?: (planId: string, key: string, state: DemoState) => Promise<boolean>;
}

export const DemoContext = createContext<DemoActions | null>(null);
export function useDemo(): DemoActions {
  const v = useContext(DemoContext);
  if (!v) throw new Error("useDemo outside DemoContext");
  return v;
}

const STATE_ICON: Record<DemoState | "n", LucideIcon> = {
  v: CircleCheck,
  x: CircleX,
  u: CircleAlert,
  k: TriangleAlert,
  n: CircleDashed,
};

/** State badge: always icon + words, never colour alone. `found`: a couldn't-confirm value
 *  the read-back found but could not fully confirm (flag DISPLAY_FOUND_NOT_CONFIRMED). */
export function StateBadge({ state, found = false }: { state: DemoState | "n"; found?: boolean }) {
  const Icon = STATE_ICON[state];
  return (
    <span className={cx(s.b, s[state])}>
      <Icon size={14} strokeWidth={2.5} aria-hidden className={s.icon} />
      {state == "n" ? "Not stated" : found && state == "u" ? "Found, not fully confirmed" : LB[state]}
    </span>
  );
}

/** The conditions a verified value travels with (shown-claim.ts), always in view: the same
 *  list on the card, the comparison cell and (as words) in chat and the export. */
export function ClaimConditions({ conditions }: { conditions: readonly string[] }) {
  if (!conditions.length) return null;
  return (
    <div className={s.cond}>
      <span className={s.condLabel}>Conditions:</span>{" "}
      {conditions.length === 1 ? (
        conditions[0]
      ) : (
        <ul>
          {conditions.map((k) => (
            <li key={k}>{k}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SourceButton({ id, k, label }: { id: string; k: string; label: string }) {
  const { openSource } = useDemo();
  return (
    <button type="button" className={s.srcl} onClick={(e) => openSource(id, k, e.currentTarget)}>
      <FileText size={14} aria-hidden className={s.icon} />
      {label}
    </button>
  );
}

/** The page link under a value: what a click does, in words, then the page. A confirmed
 *  value says "See it in the PDF"; any other says "Check it in the PDF" (PROOF). */
function ProofLink({ id, k, state, page }: { id: string; k: string; state: DemoState; page: string }) {
  const { openSource } = useDemo();
  const confirmed = state === "v" || state === "x";
  return (
    <button
      type="button"
      className={cx(s.srcl, s.proof, confirmed && s.proofSee)}
      onClick={(e) => openSource(id, k, e.currentTarget)}
    >
      <FileText size={14} aria-hidden className={s.icon} />
      <span>
        {PROOF[state]} · {page}
      </span>
    </button>
  );
}

export function PdfButton({ docId, page, label }: { docId: string; page: number; label: string }) {
  const { openPdf } = useDemo();
  return (
    <button type="button" className={s.srcl} onClick={(e) => openPdf(docId, page, e.currentTarget)}>
      <FileText size={14} aria-hidden className={s.icon} />
      {label}
    </button>
  );
}

/** One plan's value for one benefit (the demo's `cell`). */
/** A checked plain line, its glossary terms marked: hover, focus or tap shows the general
 *  definition (D-095), rendered only while open so the line reads as itself. The
 *  definition is general info, never a claim about the plan. */
export function PlainLine({ text }: { text: string }) {
  return (
    <div className={s.pl}>
      {glossaryPieces(text).map((p, i) => ("text" in p ? p.text : <Term key={i} term={p.term} definition={p.definition} />))}
    </div>
  );
}

function Term({ term, definition }: { term: string; definition: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className={s.term} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      {/* a span, not a <button>: a term of several words wraps like the line around it */}
      <span
        role="button"
        tabIndex={0}
        className={s.termBtn}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {term}
      </span>
      {open && (
        <span role="tooltip" id={id} className={s.termTip}>
          {definition}
        </span>
      )}
    </span>
  );
}

/** `card`: a plan's own card or list (never a comparison cell) - only there a yellow value
 *  shows as "Found, not fully confirmed" (owner 2026-12-12), with its reason, the
 *  limitations words and the page. Elsewhere it is a plain couldn't confirm. */
export function Cell({ id, k, card = false }: { id: string; k: string; card?: boolean }) {
  const { M } = useDemo();
  const c = M.F(id, k);
  if (c && card && c.y)
    return (
      <>
        <StateBadge state={c.s} found />
        <div className={s.val}>{c.y.v}</div>
        <div className={s.found}>
          {c.y.r}
          {c.y.rp ? (
            <>
              {" "}
              <PdfButton docId={M.docOf(id).id} page={c.y.rp} label={M.pageLabel(id, c.y.rp)} />
            </>
          ) : null}
        </div>
        <div className={s.ex}>{c.y.lim}</div>
        <ClaimConditions conditions={c.y.c ?? []} />
        {c.w && (
          <div className={s.q}>
            In the document: <mark>{c.w}</mark>
          </div>
        )}
        <ProofLink id={id} k={k} state={c.s} page={M.pageLabel(id, c.p)} />
        <ReportButton id={id} k={k} state={c.s} />
      </>
    );
  if (!c)
    return (
      <>
        <StateBadge state="n" />
        <div className={s.ex}>
          This document doesn&apos;t mention it. We searched the whole document; that&apos;s not the same as excluded.
        </div>
      </>
    );
  return (
    <>
      <StateBadge state={c.s} found={Boolean(c.r)} />
      <div className={s.val}>{c.d}</div>
      {c.o && (
        <div className={s.found}>
          Out-of-network: {c.o.v}
          <ClaimConditions conditions={c.o.c ?? []} />
        </div>
      )}
      {c.h && <div className={s.ex}>{c.h}</div>}
      {c.r && <div className={s.found}>{c.r}</div>}
      {c.cp && (
        <div className={s.ex}>
          {conflictText(c.cp)}{" "}
          {[...new Set(c.cp)]
            .filter((p) => p !== c.p)
            .map((p) => (
              <PdfButton key={p} docId={M.docOf(id).id} page={p} label={M.pageLabel(id, p)} />
            ))}
        </div>
      )}
      {c.pl && <PlainLine text={c.pl} />}
      <ClaimConditions conditions={cardConditions(c.c ?? [], c.pl)} />
      {c.dn && <div className={s.cond}>{c.dn}</div>}
      {c.w && (
        <div className={s.q}>
          In the document: <mark>{c.w}</mark>
        </div>
      )}
      <ProofLink id={id} k={k} state={c.s} page={M.pageLabel(id, c.p)} />
      <ReportButton id={id} k={k} state={c.s} />
    </>
  );
}

/** "Report a wrong value" under one fact. Sends only which fact and the state shown. */
function ReportButton({ id, k, state }: { id: string; k: string; state: DemoState }) {
  const { report } = useDemo();
  const [sent, setSent] = useState<"idle" | "busy" | "done" | "failed">("idle");
  if (!report) return null;
  if (sent === "done")
    return (
      <span className={cx(s.muted, s.small)} role="status">
        Reported. Thank you.
      </span>
    );
  return (
    <>
      <button
        type="button"
        className={s.srcl}
        disabled={sent === "busy"}
        onClick={async () => {
          setSent("busy");
          setSent((await report(id, k, state).catch(() => false)) ? "done" : "failed");
        }}
      >
        <Flag size={14} aria-hidden className={s.icon} />
        Report a wrong value
      </button>
      {sent === "failed" && (
        <span className={cx(s.muted, s.small)} role="status">
          Couldn&apos;t send the report. Try again.
        </span>
      )}
    </>
  );
}

/** Benefit name, its general explanation, and Differs / Different basis marks. */
export function BenefitLabel({ k, ids }: { k: string; ids?: string[] }) {
  const { M } = useDemo();
  const marks = ids ? M.rowMarks(k, ids) : null;
  return (
    <>
      <div className={s.rowname}>{M.CAT[k][1]}</div>
      {M.CAT[k][2] && <div className={s.ex}>General info: {M.CAT[k][2]}</div>}
      {marks?.differentBasis && <span className={cx(s.mk, s.bas)}>Different basis</span>}
      {marks?.differs && <span className={cx(s.mk, s.d)}>Differs</span>}
    </>
  );
}
