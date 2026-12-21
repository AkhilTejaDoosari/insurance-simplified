"use client";

import { Check, X } from "lucide-react";
import s from "../demo.module.css";
import { SourceButton, cx } from "./shared";

/** The example notes use the V2-preview's one neutral plain-line template ("For <label>, the
 *  document states <value>."): no sentence says who pays (owner §4 #39, docs/v2/scope.md).
 *  ``live``: the app on the user's own documents. Its "You upload" step says "Deleted after 24
 *  hours." in the upload screen's words (owner, 2026-11-29): reads refuse a session at 24 hours
 *  and the hourly sweep deletes it (app/lib/ops/session-lifetime.ts, docs/operations.md §2).
 *  /demo keeps the approved copy. */
/** The live landing's "Try a sample plan" (owner orders 2026-12-04 and 2026-12-20: two public
 *  SBCs from the same employer, opened as a comparison). When no
 *  sample is seeded (or anything fails) the click says so in plain words: fail closed. */
export interface SampleOffer {
  busy: boolean;
  error: string;
  onTry: () => void;
}

export function Landing({
  go,
  live = false,
  sample,
}: {
  go: (p: "upload" | "find") => void;
  live?: boolean;
  sample?: SampleOffer;
}) {
  return (
    <div className={s.page}>
      <section className={s.hero}>
        <div>
          {live ? (
            // owner 2026-12-20: SBC-first
            <h1 className={s.heroLong}>
              Understand and compare US health plans{" "}
              <span className={s.heroSub}>(Summary of Benefits and Coverage).</span>
            </h1>
          ) : (
            <h1>Your insurance fine print, in plain words.</h1>
          )}
          <p className={s.lede}>
            Upload up to five plan documents. We pull out what you&apos;ll pay, what&apos;s covered and what isn&apos;t,
            explain every term, and link each fact to the page it came from.
          </p>
          <div className={s.heroActions}>
            <button type="button" className={s.btn} onClick={() => go("upload")}>
              Compare my documents
            </button>
            {live && sample && (
              <button type="button" className={cx(s.btn, s.sec)} onClick={sample.onTry} disabled={sample.busy} aria-busy={sample.busy}>
                {sample.busy ? "Opening the sample…" : "Try a sample plan"}
              </button>
            )}
            <button type="button" className={cx(s.btn, s.sec)} onClick={() => go("find")}>
              I don&apos;t have my documents
            </button>
          </div>
          {live && sample && (
            <p className={s.sampleNote}>
              No upload needed: the sample compares two public plans from the same employer, as at open enrollment.
            </p>
          )}
          {live && sample?.error && (
            <p className={s.assurance} role="status">
              {sample.error}
            </p>
          )}
          <p className={s.assurance}>
            If something can&apos;t be confirmed from your document, we say so and show you where to look.
            {live && (
              <>
                {" "}
                <a className={s.accLink} href="/accuracy">
                  How accurate is this?
                </a>
              </>
            )}
          </p>
        </div>
        <div
          className={s.sheetwrap}
          role="group"
          aria-label="Example: a demo plan document with highlighted phrases and their plain-English explanations"
        >
          <div className={s.sheet}>
            <div className={s.doctitle}>Campus Care Student Health Plan</div>
            <div className={s.docmeta}>Demo document, excerpt</div>
            <p>
              Section 4. Deductible. The Insured Person must satisfy the{" "}
              <span className={s.sweep}>Deductible of $250 per Injury or Sickness</span> before benefits are payable. The
              Deductible applies separately to each covered Injury or Sickness.
            </p>
            <p>
              Section 5. Limitations.{" "}
              <span className={cx(s.sweep, s.two)}>Pre-existing conditions are excluded for the first 12 months</span> of
              continuous coverage under this Policy.
            </p>
            <p>All benefits are subject to the Schedule of Benefits and the terms of the Policy.</p>
          </div>
          <div className={s.margin}>
            <div className={cx(s.note, s.n1)}>
              <b>In plain words</b>
              For Deductible, the document states $250 per Injury or Sickness.
              <br />
              <SourceButton id="c1" k="ded" label="See it on page 2" />
            </div>
            <div className={cx(s.note, s.n2)}>
              <b>In plain words</b>
              For Pre-existing conditions, the document states &quot;excluded for the first 12 months&quot;.
              <br />
              <SourceButton id="c1" k="pre" label="See it on page 9" />
            </div>
          </div>
        </div>
      </section>
      <section className={s.flow}>
        <h2>How a fact gets to your screen</h2>
        <p className={s.sub}>An AI reads your documents. Code then checks every value against the page before you see it.</p>
        <ol className={s.steps}>
          <li>
            <b>You upload</b>
            <span>One to five plan PDFs. {live ? "Deleted after 24 hours." : "They're deleted after 24 hours."}</span>
          </li>
          <li>
            <b>We read every page</b>
            <span>Tables, columns and plan levels, in the document&apos;s own words.</span>
          </li>
          <li>
            <b>We check it twice</b>
            <span>The value must be on the page, and a second AI must agree on what it means.</span>
          </li>
          <li>
            <b>You see it, with its page</b>
            <span>Side by side, in plain English, ordered by what matters most.</span>
          </li>
        </ol>
        <div className={s.promise}>
          <div>
            <h3>What you can count on</h3>
            <ul>
              {[
                "Every fact on screen comes from your document, with its page.",
                '"Not covered" and "not mentioned" are never mixed up.',
                "Every insurance term is explained where it appears.",
              ].map((t) => (
                <li key={t}>
                  <Check size={18} strokeWidth={3} aria-hidden className={s.yesIc} />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>What we won&apos;t do</h3>
            <ul>
              {["Tell you which plan to buy, or sell you one.", "Fill gaps with guesses.", ...(live ? [] : ["Keep your documents after 24 hours."])].map(
                (t) => (
                  <li key={t}>
                    <X size={18} strokeWidth={3} aria-hidden className={s.noIc} />
                    {t}
                  </li>
                ),
              )}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
