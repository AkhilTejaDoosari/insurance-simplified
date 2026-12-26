import type { Metadata } from "next";
import Link from "next/link";
import s from "../demo/demo.module.css";
import a from "../accuracy/accuracy.module.css";
import p from "./privacy.module.css";
import { OWNER_ANSWERS, openPoints, type OwnerAnswers } from "./notice";

export const metadata: Metadata = {
  title: "Privacy | Insurance Simplified",
  description: "What this site does with the documents you upload, who receives them, and when they are deleted.",
};

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** /privacy: static. Where each statement comes from: docs/privacy-notice-draft.md. */
export default function PrivacyPage() {
  return <PrivacyNotice answers={OWNER_ANSWERS} />;
}

function PrivacyNotice({ answers }: { answers: OwnerAnswers }) {
  const open = openPoints(answers);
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
          </div>
        </div>
      </header>

      <main className={s.page}>
        <section className={p.top}>
          <h1>Privacy</h1>
          <p className={s.lede}>
            Your documents are deleted after 24 hours. No AI company sees them unless you agree.
          </p>
          {answers.approvedOn && <p className={s.muted}>In force since {longDate(answers.approvedOn)}.</p>}
          {open.length > 0 && (
            <div className={p.draft} role="note" aria-label="Draft">
              <b>This is a draft and not in force yet.</b> Still open:
              <ul>
                {open.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className={a.row}>
          <h2>What this site is</h2>
          <div className={a.body}>
            <p>
              A free site that reads the health plan documents (PDFs) you upload and shows what each one states, with the
              page it is on. It gives information, not insurance, medical, legal or financial advice.
            </p>
            <p>There are no accounts. We don&apos;t sell data, show ads or build profiles.</p>
            <p data-testid="adults">
              <b>This site is for adults, 18 and over.</b>
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>What we keep, and for how long</h2>
          <div className={a.body}>
            <dl className={a.terms}>
              <div>
                <dt>Your PDFs</dt>
                <dd>With their file names, the text of their pages and what we read from them, to show you the results. Deleted after 24 hours.</dd>
              </div>
              <div>
                <dt>One cookie</dt>
                <dd>A random key, so that only your browser can open your results. It lasts 24 hours.</dd>
              </div>
              <div>
                <dt>Your IP address</dt>
                <dd>
                  Stored only as a scrambled code (a one-way hash), to limit how often one visitor can use the site.
                  Usually deleted within 3 days.
                </dd>
              </div>
              <div>
                <dt>Wrong-value reports</dt>
                <dd>
                  If you press &quot;Report a wrong value&quot;: which value it was, and whether we showed it as confirmed. No
                  text. Deleted with your documents.
                </dd>
              </div>
              <div>
                <dt>Technical logs</dt>
                <dd>
                  Timings, counts and error codes, kept up to 14 days. Our logs never hold document text, questions or file
                  names.
                </dd>
              </div>
            </dl>
            <p>
              We don&apos;t ask for your name, phone number, age or visa status. Please don&apos;t upload papers that contain
              personal details, such as a member ID card or a letter addressed to you. The plan&apos;s Summary of Benefits and
              Coverage is enough.
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>How deletion works</h2>
          <div className={a.body}>
            <p>
              After 24 hours the site refuses to open your results. A job that runs every hour then deletes them, normally
              within about 25 hours of the upload.
            </p>
            <p>
              Our database plan makes no automatic backups, and our file store keeps no old versions, so a deleted file is
              gone.
            </p>
            <p>We can&apos;t delete text that an AI company already received. How long they keep it is below.</p>
          </div>
        </section>

        <section className={a.row}>
          <h2>If you agree to the AI checks</h2>
          <div className={a.body}>
            <p>
              You choose this when you upload. If you don&apos;t agree, only our own software reads your document and no AI
              company sees it.
            </p>
            <dl className={a.terms}>
              <div>
                <dt>Google (Gemini)</dt>
                <dd>
                  <p>
                    Gets the text of every page first, to look for hidden instructions to an AI. Later it gets the values we
                    found, with the printed lines around them, to check what they mean.
                  </p>
                  <p>
                    Google says it doesn&apos;t use this to improve its products. It keeps it for 55 days to detect abuse, and
                    its staff may look at flagged content.
                  </p>
                </dd>
              </div>
              <div>
                <dt>Anthropic (Claude)</dt>
                <dd>
                  <p>Gets the pages our own software couldn&apos;t settle, and the pages next to them, to read them.</p>
                  <p>
                    Anthropic says it doesn&apos;t train its models on this. It deletes it within 30 days, but may keep flagged
                    content for up to 2 years and safety scores for up to 7 years.
                  </p>
                </dd>
              </div>
            </dl>
            <p>Both may keep data longer if the law requires it.</p>
            <p data-testid="outside-us">
              <b>These AI companies may process your document&apos;s text outside the United States.</b>
            </p>
          </div>
        </section>

        <section className={a.row}>
          <h2>Who else handles your data</h2>
          <div className={a.body}>
            <dl className={a.terms}>
              <div>
                <dt>Vercel</dt>
                <dd>
                  <p>Runs this website, so everything you send passes through it.</p>
                  <p data-testid="vercel-training">
                    {answers.vercelTrainingOptOut
                      ? "Its free plan may use content to train AI models unless the account owner opts out. We have opted out."
                      : "Its free plan may use content to train AI models unless the account owner opts out."}
                  </p>
                </dd>
              </div>
              <div>
                <dt>Amazon (AWS)</dt>
                <dd>Stores your PDFs, encrypted, and runs our reading software, in Ohio, USA.</dd>
              </div>
              <div>
                <dt>Supabase</dt>
                <dd>Our database: file names, the text of the pages, the results and the scrambled IP codes. No PDFs.</dd>
              </div>
              <div>
                <dt>GitHub</dt>
                <dd>Starts our hourly jobs, such as the deletion. It gets none of your data.</dd>
              </div>
            </dl>
          </div>
        </section>

        <section className={a.row}>
          <h2>Questions</h2>
          <div className={a.body}>
            {answers.contactEmail ? (
              <p>
                Write to <a href={`mailto:${answers.contactEmail}`}>{answers.contactEmail}</a>. We then have your email address
                and your message, and use them only to answer you.
              </p>
            ) : (
              <p>[Contact address: to be added]</p>
            )}
            <p>If this page changes, its date changes too.</p>
          </div>
        </section>
      </main>
    </div>
  );
}
