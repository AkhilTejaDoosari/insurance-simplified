"use client";

import { useEffect, useRef, useState } from "react";
import { Check, CircleAlert, Lock, RotateCcw, Sparkles, Upload, X } from "lucide-react";
import s from "../demo.module.css";
import { READING_STAGES, type DemoModel } from "../lib/demo-logic";
import { LIMITS_LINE, type Rejected } from "../lib/pdf-check";
import { cx } from "./shared";
import { READER_STARTING, READER_UNAVAILABLE } from "../lib/engine-wake";
import { BUSY_MESSAGE } from "@/app/lib/ops/spend-cap";

export { checkFiles, type Rejected } from "../lib/pdf-check";

const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/* ---------- the reading engine's server sleeps when unused (002 US2) ---------- */
/** `ready`: awake after a wait. `asking`: not known yet, nothing to show. */
export type ReaderState = "unknown" | "asking" | "waking" | "ready" | "awake" | "unavailable";

/** Always in the page, so a screen reader hears the line when it appears. */
export function ReaderStatus({ state }: { state: ReaderState }) {
  return (
    <div role="status">
      {state === "waking" && (
        <p className={s.readerLine}>
          <span className={s.readerDot} aria-hidden />
          {READER_STARTING}
        </p>
      )}
      {state === "unavailable" && (
        <p className={cx(s.readerLine, s.readerOff)}>
          <CircleAlert size={18} aria-hidden className={s.icon} />
          {READER_UNAVAILABLE}
        </p>
      )}
      {state === "ready" && <span className={s.srOnly}>The reader is ready.</span>}
    </div>
  );
}

/* ---------- Step 1: upload (real files) ---------- */
export function LiveUpload(p: {
  files: File[];
  rejected: Rejected[];
  /** Files being opened for the checks (pages, password, text layer). */
  checking: boolean;
  consent: boolean;
  /** A consented upload can be read by a cloud model here (GET /api/upload-options). False:
   *  no checkbox at all, and no consent is sent (owner 2026-12-04, live demo). */
  cloudUploads: boolean;
  /** Who double-checks the values (#44, owner 2026-12-07): the paid Gemini account names
   *  Google in the consent text; anything else keeps the Claude + GPT text. */
  uploadJudge?: "gemini_paid" | "openai" | null;
  /** The reading engine, asked for once files are chosen. While it starts the files wait here. */
  reader?: ReaderState;
  /** Some of the files were read already and stay chosen: reading starts them all again. */
  readBefore?: boolean;
  onAdd: (added: File[]) => void;
  onRemove: (i: number) => void;
  onConsent: (v: boolean) => void;
  onRead: () => void;
  go: (screen: "find") => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div className={s.steppage}>
      <span className={s.eyebrow}>Step 1 of 3</span>
      <h1>Compare or understand your plans</h1>
      <p className={s.muted}>
        Upload 1 to 5 plan PDFs. One plan is explained; two or more are compared. Saved insurer web pages (Print → Save as
        PDF) work too.
      </p>
      <div className={s.card} style={{ marginTop: "var(--s5)" }}>
        <button
          type="button"
          className={s.drop}
          style={over ? { borderColor: "var(--cobalt)" } : undefined}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            p.onAdd([...e.dataTransfer.files]);
          }}
        >
          <Upload size={22} aria-hidden />
          <span>
            Drop PDFs here, or <u>browse</u>
          </span>
          <span className={s.small}>{LIMITS_LINE}</span>
          <span className={s.small}>Scanned PDFs (pictures of pages) can&apos;t be read yet.</span>
        </button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          aria-label="Choose plan PDFs"
          onChange={(e) => {
            p.onAdd([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        {p.files.map((f, i) => (
          <div className={s.file} key={f.name + f.size}>
            <div className={s.fileIc} aria-hidden>
              PDF
            </div>
            <div className={s.grow}>
              <b style={{ overflowWrap: "anywhere" }}>{f.name}</b>
              <div className={cx(s.muted, s.small, s.num)}>{size(f.size)}</div>
            </div>
            <span className={s.ok}>
              <Check size={18} strokeWidth={3} aria-hidden />
              <span className={s.srOnly}>Ready</span>
            </span>
            <button type="button" className={cx(s.quiet, s.iconBtn)} onClick={() => p.onRemove(i)} aria-label={`Remove ${f.name}`}>
              <X size={14} aria-hidden />
            </button>
          </div>
        ))}
        {p.readBefore && (
          <p className={cx(s.muted, s.small)} role="status">
            Files from your last reading are still here and will be read again. Remove any you don&apos;t need.
          </p>
        )}
        {p.checking && (
          <div className={cx(s.file, s.muted, s.small)} role="status">
            Checking your files: type, size, pages and text…
          </div>
        )}
        {p.rejected.map((r) => (
          <div className={s.file} key={"x" + r.name} role="alert">
            <div className={cx(s.fileIc, s.scan)} aria-hidden>
              !
            </div>
            <div className={s.grow}>
              <b style={{ overflowWrap: "anywhere" }}>{r.name}</b>
              <div className={s.small} style={{ color: "var(--amber)" }}>
                {r.reason}
              </div>
            </div>
          </div>
        ))}
        <ReaderStatus state={p.reader ?? "unknown"} />
        {p.cloudUploads && (
          <label className={s.consent}>
            <input type="checkbox" checked={p.consent} onChange={(e) => p.onConsent(e.target.checked)} />
            <span>
              <b>
                <Sparkles size={14} aria-hidden className={s.icon} /> Let Claude read the pages our own readers can&apos;t settle,
                and let AI double-check the values
              </b>
              <br />
              {p.uploadJudge === "gemini_paid" ? (
                <span className={cx(s.muted, s.small)}>
                  Those pages are sent to Anthropic&apos;s Claude (our paid API account). Every value found is checked word
                  for word against your PDF, then confirmed by a second AI from another company: Google&apos;s Gemini (our
                  paid API account, whose inputs Google does not use to improve its products). Gemini first gets the text of
                  every page, to look for hidden instructions, and later the printed lines around each value. Anything that can&apos;t be
                  confirmed is shown as &ldquo;check page N&rdquo;. Without this, only our own readers run and nothing is marked
                  verified.
                </span>
              ) : (
              <span className={cx(s.muted, s.small)}>
                Those pages are sent to Anthropic&apos;s Claude through our AI gateway (KodeKloud). Every value found is
                checked word for word against your PDF, then confirmed by a second AI from another company: Claude checks
                what our readers found, and OpenAI&apos;s GPT checks what Claude found, so we only send it the printed lines
                and nearby text. Claude also writes one plain-English line from the printed words. Anything that
                can&apos;t be confirmed is shown as &ldquo;check page N&rdquo;. Without this, only our own readers run and
                nothing is marked verified.
              </span>
              )}
              <br />
              <span className={cx(s.muted, s.small)}>
                For adults, 18 and over. These AI companies may process the text outside the United States.{" "}
                <a href="/privacy" target="_blank" rel="noopener">
                  Privacy
                </a>
              </span>
            </span>
          </label>
        )}
        <div className={cx(s.muted, s.small)} style={{ marginTop: "var(--s3)", display: "flex", gap: "var(--s2)" }}>
          <Lock size={16} aria-hidden className={s.icon} style={{ marginTop: 3 }} />
          {/* 24 h is enforced in code: reads refuse an older session and the expiry sweep
              deletes it (app/lib/ops/session-lifetime.ts, docs/operations.md §2). */}
          <span>Deleted after 24 hours. Text inside your files is treated as data, never as instructions. Information, not advice.</span>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btn} onClick={p.onRead} disabled={!p.files.length || p.checking || p.reader === "waking"}>
            Read my documents
          </button>
          <button type="button" className={cx(s.btn, s.sec)} onClick={() => p.go("find")}>
            I don&apos;t have my documents
          </button>
        </div>
      </div>
    </div>
  );
}

/** Shown when some model checks the user consented to couldn't run (a provider refused,
 *  timed out or a cap was reached). Plain words; never an error page. */
/** `busy`: the checks were refused by a spend cap (the web's daily cap, or the engine's
 *  D-053 `spend_cap_*` reasons): the same "busy, try again later" words as a refused call. */
export function ChecksNotice({ busy = false }: { busy?: boolean }) {
  return (
    <div className={s.checksNotice} role="status">
      <CircleAlert size={18} aria-hidden className={s.icon} />
      <div>
        <b>{busy ? BUSY_MESSAGE : "Some checks couldn't run right now"}</b>
        <div className={s.small}>
          {busy ? "" : "Something went wrong on our side, not in your document. "}
          Anything we couldn&apos;t check is shown as &ldquo;Couldn&apos;t confirm&rdquo; with the page to look at.
          Nothing is marked verified unless both checks passed. You can try again later.
        </div>
      </div>
    </div>
  );
}

/** Owner order 2026-12-05 (D, upload honesty): on an upload's results when this deployment
 *  reads uploads with no AI provider (GET /api/upload-options `cloudUploads` false). */
export const UPLOAD_NO_AI_NOTE =
  "Demo: your upload is read without AI checks, so values show as Couldn't confirm with the page to check. Try the sample to see verified results.";

/** Shown only for an upload (never the sample), and only once the server has answered that no
 *  AI provider reads uploads: unknown (not asked yet) hides it, a configured provider hides it. */
export function showUploadNoAiNote(p: { live: boolean; isSample: boolean; cloudUploads: boolean | null }): boolean {
  return p.live && !p.isSample && p.cloudUploads === false;
}

export function UploadNoAiNotice() {
  return (
    <p className={s.uploadNoAi} role="note">
      {UPLOAD_NO_AI_NOTE}
    </p>
  );
}

/* ---------- Step 2: reading (real request) ---------- */
export type ReadPhase = "uploading" | "reading" | "done" | "error";

/** One background read (WP5) as the server reports it. */
export interface JobView {
  documentId: string;
  filename: string;
  status: "uploaded" | "parsing" | "extracting" | "verifying" | "completed" | "failed" | "cancelled";
  attempts: number;
  cancelRequested: boolean;
  errorCode: string | null;
}
const JOB_STAGE: Record<JobView["status"], number> = {
  uploaded: 0,
  parsing: 1,
  extracting: 2,
  verifying: 3,
  completed: 4,
  failed: 4,
  cancelled: 4,
};

export function LiveReading(p: {
  names: string[];
  phase: ReadPhase;
  error: string;
  M: DemoModel | null;
  incomplete?: boolean;
  /** The checks were refused by a spend cap: the notice says "busy, try again later". */
  busy?: boolean;
  /** Background reads: each document's real stage (else the stages advance on a timer). */
  jobs?: JobView[];
  /** The queued documents wait for the reading engine to start. */
  waking?: boolean;
  onCancel?: () => void;
  onResults: () => void;
  onRetry: () => void;
  onStartOver: () => void;
}) {
  // The engine reads all documents in one request: stages advance while it works, and
  // stop at "Verifying" until it answers. Nothing here claims progress it doesn't know.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (p.phase !== "reading") return;
    const t = setInterval(() => setTick((x) => x + 1), 2500);
    return () => clearInterval(t);
  }, [p.phase]);
  const timed = p.phase === "uploading" ? 0 : p.phase === "done" ? 4 : Math.min(3, 1 + tick);
  const jobs = p.jobs ?? [];
  const running = jobs.some((j) => JOB_STAGE[j.status] < 4);
  const cancelling = jobs.some((j) => j.cancelRequested && JOB_STAGE[j.status] < 4);

  if (p.phase === "error")
    return (
      <div className={s.steppage}>
        <span className={s.eyebrow}>Step 2 of 3</span>
        <h1>Reading your documents</h1>
        <div className={cx(s.card, s.empty)} role="alert">
          <div className={s.errorIc} style={{ marginBottom: 0 }}>
            <CircleAlert size={24} aria-hidden />
          </div>
          <h2>We couldn&apos;t read your documents</h2>
          <p className={s.muted}>{p.error}</p>
          <div className={s.actions} style={{ marginTop: 0 }}>
            <button type="button" className={s.btn} onClick={p.onRetry}>
              <RotateCcw size={16} aria-hidden />
              Try again
            </button>
            <button type="button" className={cx(s.btn, s.sec)} onClick={p.onStartOver}>
              Choose other files
            </button>
          </div>
        </div>
      </div>
    );

  const docs = p.M?.DOCS ?? [];
  return (
    <div className={s.steppage}>
      <span className={s.eyebrow}>Step 2 of 3</span>
      <h1>Reading your documents</h1>
      <div className={s.card}>
        {p.names.map((name, i) => {
          const job = jobs[i];
          const stage = job ? JOB_STAGE[job.status] : timed;
          const d = docs.find((x) => x.file === name) ?? (job ? undefined : docs[i]);
          const plan = d?.plans[0];
          const keys = plan && p.M ? p.M.KEYS.filter((k) => p.M!.F(plan, k)) : [];
          const u = keys.filter((k) => p.M!.F(plan!, k)?.s === "u").length;
          const k = keys.filter((k) => p.M!.F(plan!, k)?.s === "k").length;
          return (
            <div className={cx(s.file, s.fileBlock)} key={name + i} style={i == 0 ? { borderTop: 0, paddingTop: 0 } : undefined}>
              <b style={{ overflowWrap: "anywhere" }}>{name}</b>
              <div className={cx(s.muted, s.small)}>{stage >= 2 && d ? "1 plan: " + d.family : stage === 0 ? "Waiting…" : null}</div>
              <div
                className={s.bar}
                role="progressbar"
                aria-label={`${name} progress`}
                aria-valuemin={0}
                aria-valuemax={READING_STAGES.length}
                aria-valuenow={stage + 1}
                aria-valuetext={READING_STAGES[stage]}
              >
                {READING_STAGES.map((x, j) => (
                  <span key={x} className={j <= stage ? s.on : undefined} />
                ))}
              </div>
              {stage < 4 && (
                <div className={s.skeleton} aria-hidden>
                  {[0, 1].map((r) => (
                    <div className={s.skelRow} key={r}>
                      <span className={s.skel} style={{ width: r ? "70%" : "100%" }} />
                      <span className={s.skel} style={{ width: r ? "55%" : "85%" }} />
                      <span className={s.skel} style={{ width: r ? "40%" : "65%" }} />
                    </div>
                  ))}
                </div>
              )}
              <div className={cx(s.small, s.num)} aria-live="polite">
                {job?.status === "failed" ? (
                  <span style={{ color: "var(--amber)" }}>This document couldn&apos;t be read.</span>
                ) : job?.status === "cancelled" ? (
                  <span className={s.muted}>Cancelled</span>
                ) : stage >= 4 && !d ? (
                  "Done"
                ) : stage >= 4 ? (
                  <span>
                    <span className={s.ok}>
                      <Check size={16} strokeWidth={3} aria-hidden />
                    </span>{" "}
                    {keys.length} benefits found
                    {u ? ", " + u + " couldn't be confirmed" : ""}
                    {k ? ", " + k + " conflicting" : ""}
                  </span>
                ) : (
                  READING_STAGES[stage] + "…"
                )}
              </div>
            </div>
          );
        })}
        <ReaderStatus state={p.waking ? "waking" : "unknown"} />
        <div className={cx(s.muted, s.small)} style={{ marginTop: "var(--s3)" }}>
          Reading takes up to a few minutes per document. Keep this page open.
        </div>
        {p.phase === "reading" && running && p.onCancel && (
          <button
            type="button"
            className={cx(s.btn, s.sec)}
            style={{ marginTop: "var(--s4)" }}
            onClick={p.onCancel}
            disabled={cancelling}
          >
            {cancelling ? "Cancelling…" : "Cancel reading"}
          </button>
        )}
        {p.phase === "done" && p.incomplete && <ChecksNotice busy={p.busy} />}
        {p.phase === "done" && (
          <button type="button" className={s.btn} style={{ marginTop: "var(--s4)" }} onClick={p.onResults}>
            See results
          </button>
        )}
      </div>
    </div>
  );
}
