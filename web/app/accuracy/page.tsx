import type { Metadata } from "next";
import Link from "next/link";
import HeaderLinks from "@/app/components/HeaderLinks";
import s from "../demo/demo.module.css";
import a from "./accuracy.module.css";
import { ACCURACY, mean, percent, type ExperimentalNumbers } from "./numbers";

export const metadata: Metadata = {
  title: "How accurate is this? | Insurance Simplified",
  description: 'What we measured, how each value is checked, and what "Couldn\'t confirm" means.',
};

const count = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });
const list = (values: readonly number[]) => new Intl.ListFormat("en-US").format(values.map(count));
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** /accuracy: static. Every number comes from numbers.ts (measured), never typed here. */
export default function AccuracyPage() {
  const { sbc, student, travel, measuredOn, savedAnswersRechecked, experimentalMeasuredOn } = ACCURACY;
  const confirmed = mean(sbc.confirmedPerRun);
  const runs = sbc.confirmedPerRun.length;
  const share = percent(confirmed, sbc.keyedValues, 1);

  return (
    <div className={s.root}>
      <header className={s.site}>
        <div className={s.siteIn}>
          <Link href="/" className={s.brand} aria-label="Insurance Simplified home">
            {/* eslint-disable-next-line @next/next/no-img-element -- the 30px logo needs no optimisation */}
            <img src="/insurance-simplified-icon.png" alt="" />
            <span className={s.wordmark}>
              Insurance<b>Simplified</b>
            </span>
          </Link>
          <div className={s.topright}>
            <span className={s.tagline}>Document-first. Evidence-led.</span>
            <HeaderLinks />
          </div>
        </div>
      </header>

      <main className={s.page}>
        <section className={a.top}>
          <div>
            <h1>How accurate is this?</h1>
            <p className={s.lede}>
              In our tests, the app confirmed {share} of the values we checked on a Summary of Benefits and
              Coverage (SBC). When it finds a value but can&apos;t confirm it, it says so and gives you the page.
            </p>
          </div>
          <div className={a.result}>
            <p className={a.figure} data-testid="headline-share">
              {share}
            </p>
            <p className={a.figureLabel}>of SBC values confirmed</p>
            <div className={a.bar} aria-hidden="true">
              <span style={{ width: share }} />
            </div>
            <p className={a.caption}>
              {count(confirmed)} of {count(sbc.keyedValues)} values, on average, per test run
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>What we measured</h2>
          <div className={a.body}>
            <p>
              We compared the app&apos;s results with answer keys for {sbc.documents} public SBC documents. The keys were
              made from the printed pages, not from the app&apos;s results. They list {count(sbc.keyedValues)} values, such
              as deductibles and copays.
            </p>
            <p>
              We did {runs} fresh test runs. The app confirmed {list(sbc.confirmedPerRun)} values correctly. That is {share} on
              average. Last measured {longDate(measuredOn)}.
            </p>
            {savedAnswersRechecked && (
              <p>
                In each run the AI read every document from scratch. We changed the app&apos;s own checks after that, so we ran
                the current checks on the AI&apos;s saved answers. The AI didn&apos;t read the documents again.
              </p>
            )}
            <p>
              <b>The limit of this test:</b> these are documents we also used while building the app. A new document can do
              better or worse.
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>Mistakes we looked for</h2>
          <div className={a.body}>
            <ul className={a.counts}>
              <li>
                <b>{count(sbc.wrongShownAsConfirmed)}</b> <span>wrong values shown as confirmed</span>
              </li>
              <li>
                <b>{count(sbc.hiddenConditions)}</b>{" "}
                <span>confirmed values shown without an important condition the app had found</span>
              </li>
            </ul>
            <p>
              Both counts are from the same {runs} test runs. The first one covers the {count(sbc.keyedValues)} values in
              our answer keys. The app also shows confirmed values that the keys don&apos;t list, and this test
              doesn&apos;t check those.
            </p>
            <p>
              This test checks a value, its row and its column. It doesn&apos;t check which of a plan&apos;s prices we show
              first, or the name we show it under. In a separate check of the live site, a price that was only for some
              people was shown as the plan&apos;s price. We fixed that, but the counts above would not have caught it.
            </p>
            <p>
              {count(sbc.wrongShownAsConfirmed)} found in testing is not a promise. Before you rely on a value, look at the
              page it came from.
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>How checking works</h2>
          <div className={a.body}>
            <ol className={a.steps}>
              <li>
                <b>An AI reads the document</b>
                <span>It suggests values, such as a copay, and where each one is printed.</span>
              </li>
              <li>
                <b>A second AI checks the meaning</b>
                <span>It comes from another company. It can agree or disagree, but it can&apos;t change a value.</span>
              </li>
              <li>
                <b>Code proves the value against the PDF</b>
                <span>The value must be printed on that page. In a table, it must be in the right row and column.</span>
              </li>
            </ol>
            <p>If any of these checks fails, the value is not shown as confirmed.</p>
          </div>
        </section>

        <section className={a.row}>
          <h2>When you upload your own plan</h2>
          <div className={a.body}>
            <p>
              These numbers are for documents read with the AI checks on. You choose that when you upload. Without it, almost
              every value says &quot;Couldn&apos;t confirm&quot;.
            </p>
            <p>
              AI reading has a daily limit, for each visitor and for the whole site. When a limit is reached, the app asks you
              to come back later. It never shows a value as confirmed because a check was skipped.
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>What &quot;Couldn&apos;t confirm&quot; means</h2>
          <div className={a.body}>
            <p>The value may well be right. We couldn&apos;t prove it, so check the page we link to.</p>
            <dl className={a.terms}>
              <div>
                <dt>Couldn&apos;t confirm</dt>
                <dd>The app found something on the page but couldn&apos;t prove what it says.</dd>
              </div>
              <div>
                <dt>Not covered</dt>
                <dd>The document says the plan doesn&apos;t cover it.</dd>
              </div>
              <div>
                <dt>Not stated</dt>
                <dd>The app searched the whole document and didn&apos;t find the benefit.</dd>
              </div>
            </dl>
            <p>
              The app can also miss a value completely. If something important to you isn&apos;t on the screen, look for it
              in the document.
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>What it costs to read one SBC</h2>
          <div className={a.body}>
            <p>
              About ${sbc.aiCostPerDocumentUsd} in AI costs per document, on average, in the same test runs. That covers the
              reading and the checking by AI, not our servers.
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>Student and travel plans are experimental</h2>
          <div className={a.body}>
            <p>The app confirms far fewer values in these documents, and the test was small.{experimentalMeasuredOn && ` Last measured ${longDate(experimentalMeasuredOn)}.`}</p>
            <ul className={a.counts}>
              <Experimental name="student" n={student} />
              <Experimental name="travel" n={travel} />
            </ul>
          </div>
        </section>

        <section className={a.row}>
          <h2>Information, not advice</h2>
          <div className={a.body}>
            <p>
              The app helps you read and compare plan documents. It doesn&apos;t tell you which plan to choose. If a value
              matters to your decision, check it in the document or ask the insurer.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}

function Experimental({ name, n }: { name: string; n: ExperimentalNumbers }) {
  return (
    <li>
      <b>{percent(n.confirmedMean, n.keyedValues, 0)}</b>{" "}
      <span>
        of {name} plan values confirmed ({count(n.confirmedMean)} of {count(n.keyedValues)} on average, in {n.documents}{" "}
        documents)
      </span>
    </li>
  );
}
