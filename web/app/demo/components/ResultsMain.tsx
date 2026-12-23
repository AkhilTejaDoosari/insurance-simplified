"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CircleAlert,
  CircleHelp,
  Copy,
  FileText,
  Mail,
  Menu,
  X,
  type LucideIcon,
} from "lucide-react";
import s from "../demo.module.css";
import type { DemoCut } from "../lib/demo-adapter";
import {
  CONTACT_KIND,
  GN,
  GROUP_TIERS,
  PURPOSE,
  money,
  needsSet,
  nothingScored,
  type BreakdownMark,
  type ContactCard,
  type DemoModel,
  type NeedState,
} from "../lib/demo-logic";
import { MAILTO_SAFE_LENGTH, buildDrafts } from "../lib/email-drafts";
import { ReaderStatus } from "./LiveScreens";
import { BenefitLabel, Cell, DemoContext, PdfButton, SourceButton, cx, useDemo, type DemoActions } from "./shared";

/** The engine's comparison of the plans on screen (live results, 2+ plans; D-070). */
export type CompareState =
  | { status: "loading" }
  | { status: "ready"; M: DemoModel }
  /** The engine's server is starting (002 US2); the comparison is asked again once it is awake. */
  | { status: "waking" }
  /** The engine is not connected, refused, or its answer couldn't be proven. `asleep`: its server
   *  can't be started now. */
  | { status: "unavailable"; asleep?: boolean };

const vars = (v: Record<string, string | number>) => v as CSSProperties;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A document's family name as the header shows it (D-063): the printed name links to the
 * page that prints it; a name not printed in the document ("Plan in <file>") says so.
 * `link` false: plain words (the screen-reader copy of the phone header).
 */
function FamilyName({ docId, link = true }: { docId: string; link?: boolean }) {
  const { M, openPdf } = useDemo();
  const d = M.docById(docId);
  if (d.nameFrom == "document" && d.namePage && link)
    return (
      <button
        type="button"
        className={s.famLink}
        aria-label={`${d.family}: the name as printed on page ${d.namePage}. Open the PDF`}
        onClick={(e) => openPdf(d.id, d.namePage as number, e.currentTarget)}
      >
        {d.family}
      </button>
    );
  return (
    <>
      <span>{d.family}</span>
      {d.nameFrom == "file" && <span className={s.famNote}>Name not printed in the document</span>}
    </>
  );
}

/** Under the single plan's heading: where its name comes from (uploaded documents only). */
function NameSource({ docId }: { docId: string }) {
  const { M, openPdf } = useDemo();
  const d = M.docById(docId);
  if (d.nameFrom == "document" && d.namePage)
    return (
      <button
        type="button"
        className={s.srcl}
        aria-label={`${d.family}: the name as printed on page ${d.namePage}. Open the PDF`}
        onClick={(e) => openPdf(d.id, d.namePage as number, e.currentTarget)}
      >
        <FileText size={14} aria-hidden className={s.icon} />
        Name as printed on page {d.namePage}
      </button>
    );
  if (d.nameFrom == "file")
    return (
      <span className={cx(s.muted, s.small)}>
        The plan&apos;s name isn&apos;t printed in this document, so it is named after the file.
      </span>
    );
  return null;
}

/** What each shown document is (D-063) and what the screen must say about it first:
 *  certificate / ID card, scanned, pages not read. Nothing for older saved results. */
function DocumentNotes({ ids }: { ids: string[] }) {
  const { M } = useDemo();
  const docs = [...new Set(ids.map((i) => M.docOf(i).id))].map((id) => M.docById(id)).filter((d) => d.kind);
  if (!docs.length) return null;
  return (
    <div className={s.docNotes}>
      <div className={s.counts} style={{ marginTop: 0 }}>
        {docs.map((d) => (
          <span key={d.id}>
            <b>{d.family}</b>: {d.type}
          </span>
        ))}
      </div>
      {docs.flatMap((d) =>
        M.docNotices(d.id).map((n) => (
          <div className={s.checksNotice} role="note" key={d.id + n}>
            <CircleAlert size={18} aria-hidden className={s.icon} />
            <div>
              {docs.length > 1 && <b>{d.family}: </b>}
              {n}
            </div>
          </div>
        )),
      )}
    </div>
  );
}

const MARK: Record<BreakdownMark, [LucideIcon, string]> = {
  met: [Check, "Met"],
  missed: [X, "Not met"],
  unknown: [CircleHelp, "Unknown"],
  basis: [ArrowLeftRight, "Not scored"],
};

function Gauge({ id, ids, needs, animate }: { id: string; ids: string[]; needs: NeedState[]; animate: boolean }) {
  const { M } = useDemo();
  const sc = M.score(id, ids, needs);
  const ns = M.needsScored(id, ids, needs);
  const tone = M.gaugeTone(sc);
  const none = nothingScored(sc);
  const said = none ? "No match score: not enough checked info" : `${sc.p} percent match`;
  const arc = "M20 100 A80 80 0 0 1 180 100";
  return (
    <div className={s.gauge}>
      <div className={s.gaugeName}>{M.nm(id)}</div>
      <svg viewBox="0 0 200 115" role="img" aria-label={said}>
        <title>{said}</title>
        <path d={arc} fill="none" stroke="var(--rule)" strokeWidth="14" strokeLinecap="round" />
        {!none && sc.p > 0 && (
          <path
            d={arc}
            pathLength={100}
            fill="none"
            stroke={`var(--${tone})`}
            strokeWidth="14"
            strokeLinecap="round"
            className={cx(s.arc, animate && s.animate)}
            style={vars({ "--p": sc.p })}
          />
        )}
        <text x="100" y="92" textAnchor="middle" className={s.gaugeNum}>
          {none ? "—" : `${sc.p}%`}
        </text>
      </svg>
      <div className={s.muted} style={{ fontSize: 12 }}>
        {none ? "Not enough checked info to score" : "match to your needs"}
      </div>
      <div>
        <div className={s.small}>
          {ns.scored} of {ns.asked} needs scored
        </div>
        {sc.miss.length > 0 && <div className={s.gaugeMiss}>Misses a must-have: {sc.miss.join(", ")}</div>}
        {ns.mustUnchecked.length > 0 && (
          <div className={s.gaugeUnk}>Must-have not checked: {ns.mustUnchecked.join(", ")}</div>
        )}
        {sc.unk > 0 && <div className={s.gaugeUnk}>{sc.unk} couldn&apos;t be confirmed</div>}
        <details>
          <summary>Breakdown</summary>
          {sc.li.map((l) => {
            const [Icon, word] = MARK[l.mark];
            return (
              <div key={l.text} className={cx(s.brk, s[l.mark])}>
                <Icon size={14} strokeWidth={2.75} aria-hidden />
                <span>
                  <span className={s.srOnly}>{word}: </span>
                  {l.text}
                </span>
              </div>
            );
          })}
        </details>
      </div>
    </div>
  );
}

function ComparisonTable({
  keys,
  ids,
  swipe,
  onMove,
}: {
  keys: string[];
  ids: string[];
  swipe: boolean;
  onMove: (id: string, dir: -1 | 1) => void;
}) {
  const { M } = useDemo();
  const headRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const famRowRef = useRef<HTMLTableRowElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const fg = M.famGroups(ids);
  const style = vars({ "--n": ids.length });

  // The family row grows with long or noted names: the level row pins right under it.
  useIsoLayoutEffect(() => {
    const row = famRowRef.current;
    const box = tableRef.current;
    if (!row || !box) return;
    const measure = () => box.style.setProperty("--h1", row.offsetHeight + "px");
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => ro.disconnect();
  }, []);

  const headRows = (withMoves: boolean) => (
    <>
      <tr ref={withMoves ? famRowRef : undefined}>
        <th className={s.lab}>
          <span className={s.srOnly}>Plan family</span>
        </th>
        {fg.map((g) => (
          <th key={g.ids[0]} colSpan={g.ids.length} scope="colgroup">
            <FamilyName docId={M.docOf(g.ids[0]).id} link={withMoves} />
          </th>
        ))}
      </tr>
      <tr>
        <th className={s.lab} scope="col">
          <span>Benefit</span>
        </th>
        {ids.map((id, i) => (
          <th key={id} scope="col">
            <div className={s.lvlHead}>
              <span className={s.lvl}>{M.lv(id)}</span>
              {withMoves && (
                <span className={s.mv}>
                  {i > 0 && (
                    <button
                      type="button"
                      className={cx(s.quiet, s.iconBtn)}
                      aria-label={`Move ${M.nm(id)} left`}
                      onClick={() => onMove(id, -1)}
                    >
                      <ArrowLeft size={14} aria-hidden />
                    </button>
                  )}
                  {i < ids.length - 1 && (
                    <button
                      type="button"
                      className={cx(s.quiet, s.iconBtn)}
                      aria-label={`Move ${M.nm(id)} right`}
                      onClick={() => onMove(id, 1)}
                    >
                      <ArrowRight size={14} aria-hidden />
                    </button>
                  )}
                </span>
              )}
            </div>
          </th>
        ))}
      </tr>
    </>
  );

  const body = (
    <tbody>
      {GROUP_TIERS.map((g) => {
        const ks = keys.filter((k) => M.tier(k) == g);
        if (!ks.length) return null;
        return (
          <Fragment key={g}>
            <tr className={s.grp}>
              <td className={s.lab}>{GN[g]}</td>
              <td colSpan={ids.length} />
            </tr>
            {ks.map((k) => (
              <tr key={k}>
                <th scope="row" className={s.lab} style={{ fontWeight: 400 }}>
                  <BenefitLabel k={k} ids={ids} />
                </th>
                {fg.map((gr) => {
                  const n = M.sameForAllLevels(gr, k);
                  return n ? (
                    <td key={gr.ids[0]} colSpan={gr.ids.length}>
                      <div className={s.same}>
                        <div className={s.sameAll}>Same for all {n} levels</div>
                        <Cell id={gr.ids[0]} k={k} />
                      </div>
                    </td>
                  ) : (
                    gr.ids.map((i) => (
                      <td key={i}>
                        <Cell id={i} k={k} />
                      </td>
                    ))
                  );
                })}
              </tr>
            ))}
          </Fragment>
        );
      })}
    </tbody>
  );

  if (!swipe)
    return (
      <div className={s.tw} ref={tableRef}>
        <table className={s.cmp} style={style}>
          <thead>{headRows(true)}</thead>
          {body}
        </table>
      </div>
    );

  // Phone: the header is its own table pinned under the toolbar; the body swipes
  // sideways (two plan columns per screen) and the header follows its scroll.
  const follow = (from: HTMLDivElement, to: HTMLDivElement | null) => {
    if (to && to.scrollLeft != from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };
  return (
    <div className={cx(s.tw, s.swipe)} ref={tableRef}>
      <div className={s.swipeHead} ref={headRef} onScroll={(e) => follow(e.currentTarget, bodyRef.current)}>
        <table className={s.cmp} style={style}>
          <thead>{headRows(true)}</thead>
        </table>
      </div>
      <div
        className={s.swipeBody}
        ref={bodyRef}
        onScroll={(e) => follow(e.currentTarget, headRef.current)}
        role="region"
        aria-label="Comparison table, swipe sideways for more plans"
        tabIndex={0}
      >
        <table className={s.cmp} style={style}>
          <thead className={s.srHead}>{headRows(false)}</thead>
          {body}
        </table>
      </div>
    </div>
  );
}

/** Live results: the drafts open with an empty "To" when the document gives no email
 *  address (contacts aren't read from uploaded documents yet), plus a copy fallback. */
function DraftActions({ c }: { c: ContactCard }) {
  const [copied, setCopied] = useState("");
  const d = buildDrafts({ family: c.family, levels: c.levels, questions: c.questions, email: c.email });
  const n = c.questions.length;
  const long = d.ask.href.length > MAILTO_SAFE_LENGTH;
  const text = `Subject: ${d.ask.subject}\n\n${d.ask.body}`;
  return (
    <>
      {!c.email && (
        <div className={cx(s.small, s.muted)} style={{ marginTop: "var(--s2)" }}>
          {!c.contactsRead
            ? "We don't read contact details from your documents yet."
            : c.groups.length
              ? "This document prints no email address we could confirm."
              : "We found no contact details printed in this document."}{" "}
          The draft opens with an empty &ldquo;To&rdquo;: add the insurer&apos;s email address from your document or
          their website.
        </div>
      )}
      {c.email && c.contactsRead && (
        <div className={cx(s.small, s.muted)} style={{ marginTop: "var(--s2)" }}>
          The drafts are addressed to {c.email}, as printed in this document.
        </div>
      )}
      <div className={s.mailRow}>
        <a className={cx(s.btn, s.sm)} href={d.ask.href}>
          <Mail size={16} aria-hidden />
          {n ? `Email my ${n} open question${n == 1 ? "" : "s"}` : "Write to the insurer"}
        </a>
        <a className={cx(s.btn, s.sm, s.sec)} href={d.request.href}>
          Request the plan documents
        </a>
      </div>
      <div className={s.copyRow}>
        <button
          type="button"
          className={s.quiet}
          onClick={() => {
            if (!navigator.clipboard) {
              setCopied("Copying isn't available in this browser.");
              return;
            }
            navigator.clipboard.writeText(text).then(
              () => setCopied("Copied"),
              () => setCopied("Copying isn't available in this browser."),
            );
          }}
        >
          <Copy size={14} aria-hidden />
          Copy the email text
        </button>
        <span className={cx(s.muted, s.small)} aria-live="polite">
          {copied || (long ? "This draft is long: if your email app cuts it off, paste the copied text instead." : "")}
        </span>
      </div>
    </>
  );
}

export interface ResultsMainProps {
  ids: string[];
  needs: NeedState[];
  cut: DemoCut;
  swipe: boolean;
  animateGauges: boolean;
  filterRef: RefObject<HTMLDivElement | null>;
  onShowEverything: () => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onOpenSidebar: (opener: HTMLElement) => void;
  /** Live results: email drafts even without an address in the document (DraftActions). */
  liveDrafts?: boolean;
  /** Live results with 2+ plans: the engine's comparison. Absent: the demo's own data. */
  compare?: CompareState;
  /** Ask the engine again after it couldn't compare. */
  onRetryCompare?: () => void;
}

/** The engine's contacts of one document, one line per value (D-070): kind, purposes,
 *  the value as printed, the document's own sentence, and a link to every page. */
function ContactGroups({ c }: { c: ContactCard }) {
  return (
    <>
      {c.groups.map((g) => {
        const said = g.purposes.find((p) => p.label)?.label;
        return (
          <div className={s.contactLine} key={g.kind + g.value}>
            {CONTACT_KIND[g.kind]} · {g.purposes.map((p) => PURPOSE[p.purpose]).join(", ")}: <b>{g.value}</b>
            {said && (
              <div className={s.q}>
                In the document: <mark>{said}</mark>
              </div>
            )}
            <div className={s.pageLinks}>
              {g.pages.map((p) => (
                <PdfButton key={p} docId={c.docId} page={p} label={`Page ${p}`} />
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

/** Each plan's own values, not grouped: what the screen can show when the comparison
 *  couldn't be made (never a grouping of the web's own). */
function OwnValues({ ids, cut }: { ids: string[]; cut: DemoCut }) {
  const { M } = useDemo();
  return (
    <div className={s.onecards}>
      {ids.map((i) => {
        const ks = M.singlePlanKeys(i, cut);
        return (
          <div className={s.card} key={i}>
            <h3>{M.nm(i)}</h3>
            {ks.length ? (
              ks.map((k) => (
                <div className={s.item} key={k}>
                  <BenefitLabel k={k} />
                  <div>
                    <Cell id={i} k={k} card />
                  </div>
                </div>
              ))
            ) : (
              <div className={s.muted}>Nothing to show under this filter.</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function ResultsMain({
  ids,
  needs,
  cut,
  swipe,
  animateGauges,
  filterRef,
  onShowEverything,
  onMove,
  onOpenSidebar,
  liveDrafts = false,
  compare,
  onRetryCompare,
}: ResultsMainProps) {
  const actions = useDemo();
  const { M } = actions;

  if (!ids.length)
    return (
      <div className={cx(s.card, s.empty)}>
        <div className={s.emptyIc}>
          <Menu size={24} aria-hidden />
        </div>
        <h2>No plans selected</h2>
        <p className={s.muted}>
          Select at least one plan in the <Menu size={16} aria-label="menu" className={s.icon} /> sidebar.
        </p>
        <button type="button" className={cx(s.btn, s.sm)} onClick={(e) => onOpenSidebar(e.currentTarget)}>
          Choose plans
        </button>
      </div>
    );

  const one = ids.length == 1;
  // 2+ uploaded plans: sections, groups, markers and cells are the engine's (D-070); the
  // score always stays on the base model (verified facts only, D-065)
  const CM = !one && compare?.status === "ready" ? compare.M : null;
  const waiting = !one && compare !== undefined && !CM;
  const TM = CM ?? M;
  const cmpActions: DemoActions | null = CM
    ? {
        ...actions,
        M: CM,
        openSource: (planId, k, opener) => {
          const c = CM.F(planId, k);
          if (!c) return;
          actions.openPdf(CM.docOf(planId).id, c.p, opener, {
            title: `${CM.nm(planId)}: ${CM.CAT[k][1]}`,
            look: c.look || c.w || null,
            ...(c.bx ? { box: c.bx } : {}),
          });
        },
      }
    : null;
  const scored = needsSet(needs);
  const unscored = M.unscoredNeeds(ids, needs);
  const unconfirmed = M.unconfirmedNeeds(ids, needs);
  const fs = TM.filterSummary(ids, cut);
  const sec = TM.sections(ids, cut);
  const contacts = TM.contactCards(ids);

  return (
    <>
      {!waiting && (
        <div className={s.counts}>
          {ids.map((i) => {
            const c = TM.counts(i, ids);
            return (
              <span key={i}>
                <b>{TM.nm(i)}</b>: {c.n} benefits found
                {ids.length > 1 ? `, ${c.a} in all plans, ${c.some} in some, ${c.o} only here` : ""}
              </span>
            );
          })}
        </div>
      )}

      <DocumentNotes ids={ids} />

      {scored ? (
        <>
          <div className={cx(s.gauges, swipe && s.gaugesSwipe)} style={vars({ "--n": ids.length })}>
            {ids.map((i) => (
              <Gauge key={i} id={i} ids={ids} needs={needs} animate={animateGauges} />
            ))}
          </div>
          {unscored.length > 0 && (
            <div className={cx(s.small, s.muted)}>
              Not scored: {unscored.join(", ")} — no selected document mentions it.
            </div>
          )}
          {unconfirmed.map(({ need, at }) => (
            <div key={need} className={cx(s.small, s.muted)}>
              Not scored: {need} — no checked value; printed on{" "}
              {at.map((a, j) => (
                <Fragment key={a.doc}>
                  {j > 0 && (j === at.length - 1 ? " and " : ", ")}
                  <PdfButton docId={a.doc} page={a.page} label={`page ${a.page}`} /> of {a.family}
                </Fragment>
              ))}
              .
            </div>
          ))}
        </>
      ) : (
        // no match score until the user sets needs (owner 2026-12-04)
        <div className={s.small} style={{ margin: "var(--s3) 0" }}>
          Set what matters to you to see a match score.{" "}
          <button type="button" className={s.quiet} onClick={(e) => onOpenSidebar(e.currentTarget)}>
            Your needs
          </button>
        </div>
      )}

      <div className={s.filterbar} ref={filterRef} id="filterbar" role="status">
        <span>
          Showing <b>{fs.cutLabel}</b>: {fs.shown} of {fs.total} benefits
          {fs.hidden ? `. Hidden: ${fs.hidden}` : ""}.{scored ? " The match score above always uses everything." : ""}
        </span>
        {cut < 3 && (
          <button type="button" className={s.quiet} onClick={onShowEverything}>
            Show everything
          </button>
        )}
      </div>

      {one ? (
        <>
          <div className={s.sechead}>
            <h2>{M.nm(ids[0])}</h2>
            <span className={cx(s.muted, s.small)}>Everything this document states, in plain English</span>
            <NameSource docId={M.docOf(ids[0]).id} />
          </div>
          <div className={s.tw}>
            <table className={s.cmp}>
              <tbody>
                {GROUP_TIERS.map((g) => {
                  const gk = M.singlePlanKeys(ids[0], cut).filter((k) => M.tier(k) == g);
                  if (!gk.length) return null;
                  return (
                    <Fragment key={g}>
                      <tr className={s.grp}>
                        <td className={s.lab}>{GN[g]}</td>
                        <td />
                      </tr>
                      {gk.map((k) => (
                        <tr key={k}>
                          <th scope="row" className={s.lab} style={{ fontWeight: 400 }}>
                            <BenefitLabel k={k} />
                          </th>
                          <td>
                            <Cell id={ids[0]} k={k} card />
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : waiting ? (
        compare?.status === "loading" ? (
          <div className={cx(s.card, s.compareState)} role="status">
            <div>Comparing your plans…</div>
            {[0, 1, 2].map((i) => (
              <div className={s.skelRow} key={i} aria-hidden>
                <span className={s.skel} />
                <span className={s.skel} />
                <span className={s.skel} />
              </div>
            ))}
          </div>
        ) : compare?.status === "waking" ? (
          <>
            <ReaderStatus state="waking" />
            <p className={cx(s.muted, s.small)} style={{ marginBottom: "var(--s4)" }}>
              Your comparison appears here by itself. Until then, each plan&apos;s own values are below, with their pages.
            </p>
            <OwnValues ids={ids} cut={cut} />
          </>
        ) : (
          <>
            {compare?.status === "unavailable" && compare.asleep && <ReaderStatus state="unavailable" />}
            <div className={s.checksNotice} role="status">
              <CircleAlert size={18} aria-hidden className={s.icon} />
              <div>
                <b>We couldn&apos;t compare these plans right now.</b> They are not grouped into &ldquo;in all&rdquo;,
                &ldquo;in some&rdquo; and &ldquo;only one&rdquo;. Each plan&apos;s own values are below, with their pages.
                {onRetryCompare && (
                  <>
                    {" "}
                    <button type="button" className={s.quiet} onClick={onRetryCompare}>
                      Try again
                    </button>
                  </>
                )}
              </div>
            </div>
            <OwnValues ids={ids} cut={cut} />
          </>
        )
      ) : (
        <DemoContext.Provider value={cmpActions ?? actions}>
          <div className={s.sechead}>
            <h2>In all your plans</h2>
            <span className={cx(s.muted, s.small)}>{sec.all.length} benefits every selected plan states</span>
          </div>
          {sec.all.length ? (
            <ComparisonTable keys={sec.all} ids={ids} swipe={swipe} onMove={onMove} />
          ) : (
            <div className={s.muted}>No benefit appears in every selected plan.</div>
          )}
          {sec.some.length > 0 && (
            <>
              <div className={s.sechead}>
                <h2>In some of your plans</h2>
                <span className={cx(s.muted, s.small)}>
                  {sec.some.length} benefits stated by some plans; the others don&apos;t mention them
                </span>
              </div>
              <ComparisonTable keys={sec.some} ids={ids} swipe={swipe} onMove={onMove} />
            </>
          )}
          {sec.one.length > 0 && (
            <>
              <div className={s.sechead}>
                <h2>Only in one plan</h2>
                <span className={cx(s.muted, s.small)}>
                  {sec.one.length} benefit{sec.one.length == 1 ? "" : "s"}
                </span>
              </div>
              <div className={s.onecards}>
                {ids.map((i) => {
                  const ks = sec.one.filter((k) => TM.F(i, k));
                  if (!ks.length) return null;
                  return (
                    <div className={s.card} key={i}>
                      <h3>{M.nm(i)}</h3>
                      {ks.map((k) => (
                        <div className={s.item} key={k}>
                          <BenefitLabel k={k} />
                          <div>
                            <Cell id={i} k={k} card />
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </DemoContext.Provider>
      )}

      <div className={s.sechead}>
        <h2>What if you get two separate illnesses this year?</h2>
        <span className={cx(s.muted, s.small)}>Deductibles only, using each document&apos;s own basis</span>
      </div>
      <div className={cx(s.card, s.what)}>
        {M.whatIf(ids).map((r) =>
          r.fact ? (
            <div className={s.whatRow} key={r.id}>
              <span>
                <b>{M.nm(r.id)}</b>
                <br />
                <span className={cx(s.muted, s.small)}>{r.how}</span>
              </span>
              <span className={s.amtCol}>
                <span className={s.amt}>{money(r.amount)}</span>
                <br />
                <SourceButton id={r.id} k="ded" label={M.pageLabel(r.id, r.fact.p)} />
              </span>
            </div>
          ) : (
            <div className={s.whatRow} key={r.id}>
              <b>{M.nm(r.id)}</b>
              <span className={s.muted}>{r.how}</span>
            </div>
          ),
        )}
      </div>

      <div className={s.sechead}>
        <h2>Contact the insurer</h2>
        <span className={cx(s.muted, s.small)}>
          Drafts open in your own email app. We never send email or collect your address.
        </span>
      </div>
      <div className={s.onecards}>
        {contacts.map((c) => (
          <div className={s.card} key={c.docId}>
            <h3>{c.family}</h3>
            <ContactGroups c={c} />
            {c.contacts.map((x) => (
              <div className={s.contactLine} key={x.kind + x.value}>
                {x.label}: <b>{x.value}</b>
                <br />
                <PdfButton docId={c.docId} page={x.page} label={`Page ${x.page}`} />
              </div>
            ))}
            {liveDrafts ? (
              <DraftActions c={c} />
            ) : c.questionsHref && c.requestHref ? (
              <div className={s.mailRow}>
                <a className={cx(s.btn, s.sm)} href={c.questionsHref}>
                  <Mail size={16} aria-hidden />
                  Email my {c.questions.length} open questions
                </a>
                <a className={cx(s.btn, s.sm, s.sec)} href={c.requestHref}>
                  Request the plan documents
                </a>
              </div>
            ) : (
              <div className={cx(s.small, s.muted)} style={{ marginTop: "var(--s2)" }}>
                No email address in this document. Call, or use their website.
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
