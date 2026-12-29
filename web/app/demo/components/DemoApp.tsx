"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FlaskConical, Menu, MessageCircle } from "lucide-react";
import HeaderLinks from "@/app/components/HeaderLinks";
import s from "../demo.module.css";
import {
  bundleFromComparison,
  bundleFromEngine,
  loadDemoBundle,
  type DemoBundle,
  type DemoCut,
  type DemoState,
} from "../lib/demo-adapter";
import type { CompareView } from "@/app/lib/engine/compare-view";
import type { V2Document } from "@/app/lib/engine/client";
import { demoChat, type ChatEntry } from "../lib/demo-chat";
import { askChat } from "@/app/lib/chat/client";
import { readingEndedMessage } from "@/app/lib/jobs/busy";
import { CUTN, TIERS, demoModel, unsetNeeds, type NeedState } from "../lib/demo-logic";
import type { Country } from "../lib/demo-prompt";
import { ChatPanel } from "./ChatPanel";
import { FindDocuments } from "./FindDocuments";
import { Landing } from "./Landing";
import { DEMO_PDF_NOTE, PdfViewer, demoPdfUrl, type ViewerTarget } from "./PdfViewer";
import { uploadFiles } from "../lib/upload-files";
import { consentToSend, fetchUploadOptions, type UploadJudge } from "../lib/upload-options";
import { READER_UNAVAILABLE, engineWatch, waitForEngine } from "../lib/engine-wake";
import {
  ChecksNotice,
  LiveReading,
  LiveUpload,
  UploadNoAiNotice,
  showUploadNoAiNote,
  type JobView,
  type ReadPhase,
  type ReaderState,
} from "./LiveScreens";
import { checkFilesDeep, inspectPdf, type Rejected } from "../lib/pdf-check";
import { ResultsMain, type CompareState } from "./ResultsMain";
import { Sidebar } from "./Sidebar";
import { ReadingScreen, UploadScreen } from "./StepScreens";
import { DemoContext, cx, type DemoActions } from "./shared";

type Screen = "home" | "upload" | "reading" | "results" | "find";
type Panel = "sb" | "ch";

const SHEET_BREAKPOINT = 900; // sidebar and chat become full-screen sheets below this width
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The upload API's per-file refusals (422), shown next to the files on the upload screen. */
function uploadFailures(data: unknown): Rejected[] {
  const d = (data ?? {}) as { failures?: { filename?: unknown; reason?: unknown }[] };
  return (d.failures ?? [])
    .filter((f) => typeof f.filename === "string" && typeof f.reason === "string")
    .map((f) => ({ name: f.filename as string, reason: f.reason as string }));
}

/** Words shown when the upload API refuses files; never document content. */
function uploadMessage(data: unknown): string {
  const d = (data ?? {}) as { error?: { message?: string } | string; failures?: { filename: string; reason: string }[] };
  const base = (typeof d.error === "string" ? d.error : d.error?.message) ?? "The upload failed. Please try again.";
  const files = d.failures?.map((f) => `${f.filename}: ${f.reason}`).join("; ");
  return files ? `${base} (${files})` : base;
}

/** The state a fact was shown in, as "Report a wrong value" names it (migration 0011). */
const SHOWN_STATE: Record<DemoState, string> = {
  v: "verified",
  x: "not_covered",
  u: "couldnt_confirm",
  k: "conflicting",
};

/**
 * The V2 screens (docs/v2/demo, D-038). ``source="demo"`` (/demo): the demo's own invented
 * data. ``source="live"`` (/): the real engine results of the user's uploaded session,
 * through the same adapter shape ({ CAT, DOCS, FACTS, PLANS }).
 */
export default function DemoApp({ source = "demo" }: { source?: "demo" | "live" }) {
  const live = source === "live";
  const demoM = useMemo(() => demoModel(loadDemoBundle()), []);
  const [bundle, setBundle] = useState<DemoBundle | null>(null);
  // live: the session's confirmed engine documents, and the engine's comparison of the
  // plans on screen (POST /api/compare), kept per selection
  const [engineDocs, setEngineDocs] = useState<V2Document[] | null>(null);
  const [compared, setCompared] = useState<{ key: string; state: CompareState } | null>(null);
  const [compareTick, setCompareTick] = useState(0);
  const compareCache = useRef(new Map<string, CompareState>());
  const [incomplete, setIncomplete] = useState(false);
  const [checksBusy, setChecksBusy] = useState(false);
  const [jobs, setJobs] = useState<JobView[]>([]);
  const M = useMemo(() => (live && bundle ? demoModel(bundle) : demoM), [live, bundle, demoM]);
  const chat = useMemo(() => demoChat(M), [M]);
  const M0 = demoM;

  const [screen, setScreen] = useState<Screen>("home");
  const [loaded, setLoaded] = useState<string[]>(() => M0.DOCS.filter((d) => d.initial).map((d) => d.id));
  const [sel, setSel] = useState<ReadonlySet<string>>(() => new Set(["g2", "g3", "c1", "s1"]));
  const [order, setOrder] = useState<string[]>(() => Object.keys(M0.PLANS));
  const [sb, setSb] = useState(true);
  const [ch, setCh] = useState(true);
  const [compact, setCompact] = useState(false);
  const [cut, setCut] = useState<DemoCut>(2);
  const [log, setLog] = useState<ChatEntry[]>([]);
  const [suggestionsClosed, setSuggestionsClosed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [ctry, setCtry] = useState<Country>("US");
  const [needs, setNeeds] = useState<NeedState[]>(unsetNeeds);
  // live: the session on screen is a sample comparison (POST /api/sample answered it, D-081):
  // like an upload, it shows no match score until the visitor sets needs (owner 2026-12-21)
  const [isSample, setIsSample] = useState(false);
  const [viewer, setViewerState] = useState<{ t: ViewerTarget; demo: boolean } | null>(null);
  // live: the files picked, the session read from them, and the reading state
  const [files, setFiles] = useState<File[]>([]);
  const [rejected, setRejected] = useState<Rejected[]>([]);
  const [checking, setChecking] = useState(0);
  const filesRef = useRef<File[]>([]);
  filesRef.current = files;
  const [readFiles, setReadFiles] = useState<File[]>([]); // files a finished reading already used
  const [consent, setConsent] = useState(false);
  // live: whether the consent checkbox is offered (owner 2026-12-04). Hidden until the
  // server says a consented upload can reach a cloud model; asked when the upload screen
  // opens (the landing makes no request); any doubt keeps it hidden and consent unsent.
  const [cloudUploads, setCloudUploads] = useState(false);
  const [uploadJudge, setUploadJudge] = useState<UploadJudge>(null);
  // the choice as it is now: reading may start minutes after the click, once the engine is awake
  const consentRef = useRef(false);
  consentRef.current = consentToSend(cloudUploads, consent);
  // live: the reading engine sleeps when unused (002 US2). Asked for when files are chosen and
  // again when they are read, never when a screen opens.
  const [reader, setReader] = useState<ReaderState>("unknown");
  const readerWait = useRef<{ stop: AbortController; done: Promise<"awake" | "unavailable" | "stopped"> } | null>(null);
  const undecided = useRef(false);
  const offered = useRef(false);
  const starting = useRef(false);
  const retrying = useRef(false);
  const [queuedWaking, setQueuedWaking] = useState(false);
  const [phase, setPhase] = useState<ReadPhase>("uploading");
  const [readError, setReadError] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const readSeq = useRef(0);
  const [mainW, setMainW] = useState(1000);
  const [sheets, setSheets] = useState(false);
  const [flashTick, setFlashTick] = useState(0);

  const hambRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const sbCloseRef = useRef<HTMLButtonElement>(null);
  const chCloseRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const chatRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const viewerOpener = useRef<HTMLElement | null>(null);
  const panelOpener = useRef<Record<Panel, HTMLElement | null>>({ sb: null, ch: null });
  const pendingFocus = useRef<HTMLElement | null | (() => HTMLElement | null)>(null);
  const lastOpened = useRef<Panel | null>(null);

  // Like the demo: on narrow screens both panels start closed.
  useEffect(() => {
    if (window.innerWidth < SHEET_BREAKPOINT) {
      setSb(false);
      setCh(false);
    }
    const mq = window.matchMedia(`(max-width: ${SHEET_BREAKPOINT}px)`);
    const on = () => setSheets(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const go = useCallback((p: Screen) => {
    setScreen(p);
    window.scrollTo(0, 0);
  }, []);

  /* ---------- live: upload the files, then read them through the engine ---------- */
  const show = useCallback((docs: V2Document[]) => {
    setIncomplete(docs.some((d) => d.checksIncomplete === true));
    setChecksBusy(docs.some((d) => d.checksBusy === true));
    const b = bundleFromEngine(docs);
    setBundle(b);
    setEngineDocs(docs);
    compareCache.current.clear();
    setCompared(null);
    setLoaded(b.DOCS.map((d) => d.id));
    setSel(new Set(Object.keys(b.PLANS)));
    setOrder(Object.keys(b.PLANS));
    setLog([]);
  }, []);
  /* ---------- background reads (WP5): follow the session's jobs until they all end ---------- */
  const follow = useCallback(
    async (sid: string, seq: number) => {
      remember(sid); // a reload mid-read picks the reading up again
      // The engine may have gone to sleep with these documents still queued (002 US2): then nothing
      // would ever pick them up, so it is woken for them.
      const engine = engineWatch();
      let queued = 0;
      setQueuedWaking(false);
      for (;;) {
        const r = await fetch(`/api/jobs/${encodeURIComponent(sid)}`, { credentials: "include", cache: "no-store" });
        const d = (await r.json().catch(() => null)) as {
          done?: boolean;
          jobs?: JobView[];
          engine?: { documents?: V2Document[] };
          error?: { message?: string };
        } | null;
        if (seq !== readSeq.current) return;
        if (!r.ok) throw new Error(d?.error?.message ?? "Reading failed. Please try again.");
        setJobs(d?.jobs ?? []);
        if (d?.done) {
          const docs = d.engine?.documents ?? [];
          if (!docs.length) throw new Error(readingEndedMessage(d.jobs ?? []));
          show(docs);
          setPhase("done");
          return;
        }
        const all = d?.jobs ?? [];
        if (!all.some((j) => j.status === "uploaded") || all.some((j) => /^(parsing|extracting|verifying)$/.test(j.status))) {
          queued = 0;
          setQueuedWaking(false);
        } else if (++queued % 3 === 2) {
          const state = await engine();
          if (seq !== readSeq.current) return;
          if (state === "unavailable") throw new Error(READER_UNAVAILABLE);
          setQueuedWaking(state === "waking");
        }
        await new Promise((res) => setTimeout(res, 2000));
        if (seq !== readSeq.current) return;
      }
    },
    [show],
  );
  const cancelRead = useCallback(async () => {
    if (!sessionId) return;
    const r = await fetch(`/api/jobs/${encodeURIComponent(sessionId)}/cancel`, { method: "POST", credentials: "include" });
    const d = (await r.json().catch(() => null)) as { jobs?: JobView[] } | null;
    if (d?.jobs) setJobs(d.jobs);
  }, [sessionId]);

  /** Asks what the upload screen may offer. True: AI reading is offered. */
  const loadOptions = useCallback(async (on: () => boolean) => {
    const o = await fetchUploadOptions();
    if (!on()) return false;
    undecided.current = o.undecided === true;
    setCloudUploads(o.cloudUploads);
    setUploadJudge(o.uploadJudge);
    if (!o.cloudUploads) setConsent(false);
    return o.cloudUploads;
  }, []);

  /** Wakes the engine if it sleeps and waits for it; one wait at a time. The engine decides whether
   *  AI reading is offered, so what it could not say asleep is asked before the wait ends. */
  const wakeReader = useCallback(() => {
    if (readerWait.current) return readerWait.current.done;
    const stop = new AbortController();
    let waited = false;
    offered.current = false;
    setReader("asking");
    const done = waitForEngine({
      signal: stop.signal,
      onWaking: () => {
        waited = true;
        setReader("waking");
      },
    }).then(async (state) => {
      if (state === "awake" && undecided.current) offered.current = await loadOptions(() => !stop.signal.aborted);
      if (stop.signal.aborted || state === "stopped") return "stopped" as const;
      readerWait.current = null;
      setReader(state === "awake" && waited ? "ready" : state);
      return state;
    });
    readerWait.current = { stop, done };
    return done;
  }, [loadOptions]);
  // Leaving the upload screen ends the wait; the chosen files stay chosen.
  useEffect(() => {
    if (!live || screen !== "upload") return;
    return () => {
      readerWait.current?.stop.abort();
      readerWait.current = null;
      setReader("unknown");
    };
  }, [live, screen]);

  const upload = useCallback(async () => {
    const seq = ++readSeq.current;
    setJobs([]);
    setBundle(null);
    // the earlier results' plans go with them: without the bundle nothing can look them up,
    // and a second upload in the same tab crashed the page (live test 2026-12-29)
    setEngineDocs(null);
    setCompared(null);
    setLoaded([]);
    setSel(new Set());
    setOrder([]);
    setReadError("");
    setIsSample(false);
    setNeeds(unsetNeeds());
    setPhase("uploading");
    go("reading");
    const sent = filesRef.current;
    try {
      // one form for a small set; straight to Storage for a larger one (owner §4 #68)
      const up = await uploadFiles(sent);
      const ud = up.body as { sessionId?: string } | null;
      if (seq !== readSeq.current) return;
      const refused = up.status === 422 ? uploadFailures(ud) : [];
      if (refused.length) {
        // The server's own checks refused some files: back to the files, with the reasons.
        setFiles((fs) => fs.filter((f) => !refused.some((r) => r.name === f.name)));
        setRejected(refused);
        go("upload");
        return;
      }
      if (!up.ok || !ud?.sessionId) throw new Error(uploadMessage(ud));
      setSessionId(ud.sessionId);
      setPhase("reading");
      const ex = await fetch("/api/extract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ sessionId: ud.sessionId, cloudConsent: consentRef.current }),
      });
      const ed = (await ex.json().catch(() => null)) as {
        engine?: { documents?: V2Document[] };
        error?: { message?: string };
      } | null;
      if (seq !== readSeq.current) return;
      if (!ex.ok) throw new Error(ed?.error?.message ?? "Reading failed. Please try again.");
      if (ex.status === 202) {
        // read in the background: one job per document
        await follow(ud.sessionId, seq);
        if (seq === readSeq.current) setReadFiles(sent);
        return;
      }
      const docs = ed?.engine?.documents;
      if (!docs?.length)
        throw new Error("The document reader isn't connected right now, so nothing could be read. Please try again later.");
      show(docs);
      setReadFiles(sent);
      setPhase("done");
      remember(ud.sessionId);
    } catch (e) {
      if (seq !== readSeq.current) return;
      setReadError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setPhase("error");
    }
  }, [go, show, follow]);

  /** "Read my documents": the files are sent once the engine is awake. If AI reading could only be
   *  offered now, the visitor chooses first and clicks again. */
  const read = useCallback(async () => {
    if (starting.current) return;
    starting.current = true;
    try {
      if ((await wakeReader()) !== "awake" || offered.current || !filesRef.current.length) return;
    } finally {
      starting.current = false;
    }
    await upload();
  }, [wakeReader, upload]);

  /** After an error. Documents that still wait for the engine are followed again, not sent twice;
   *  else reading starts again from the upload screen, where a wait can be seen. */
  const retryRead = useCallback(() => {
    if (!sessionId || !jobs.some((j) => j.status === "uploaded")) {
      retrying.current = true;
      go("upload");
      return;
    }
    const seq = ++readSeq.current;
    setReadError("");
    setPhase("reading");
    follow(sessionId, seq).catch((e) => {
      if (seq !== readSeq.current) return;
      setReadError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setPhase("error");
    });
  }, [sessionId, jobs, follow, go]);
  useEffect(() => {
    if (screen !== "upload" || !retrying.current) return;
    retrying.current = false;
    void read();
  }, [screen, read]);

  useEffect(() => {
    if (!live || screen !== "upload") return;
    let on = true;
    void loadOptions(() => on);
    return () => {
      on = false;
    };
  }, [live, screen, loadOptions]);

  // live upload results: whether uploads here are read by an AI provider (owner 2026-12-05, D).
  // Asked when an upload's results open; null until answered, so the note never flashes.
  const [resultsAi, setResultsAi] = useState<boolean | null>(null);
  useEffect(() => {
    if (!live || isSample || screen !== "results") return;
    let on = true;
    void fetchUploadOptions().then((o) => {
      // an engine that sleeps can't say: unknown, so no note
      if (on) setResultsAi(o.undecided ? null : o.cloudUploads);
    });
    return () => {
      on = false;
    };
  }, [live, isSample, screen]);

  /* ---------- live: "Try a sample plan" (owner order 2026-12-04, demo-first) ---------- */
  // POST /api/sample makes a brand-new normal session for this visitor (its own capability
  // cookie, 24 hours, closed like any upload) and answers its saved results through the
  // read-back gate, so the results screen opens at once. Nothing is asked of the server
  // before the click (the landing makes no request); with no sample seeded the click gets a
  // plain message (fail closed).
  const [sample, setSample] = useState({ busy: false, error: "" });
  const trySample = useCallback(async () => {
    const seq = ++readSeq.current;
    setSample((x) => ({ ...x, busy: true, error: "" }));
    try {
      const r = await fetch("/api/sample", { method: "POST", credentials: "include", cache: "no-store" });
      const d = (await r.json().catch(() => null)) as { sessionId?: string; engine?: { documents?: V2Document[] } } | null;
      if (seq !== readSeq.current) return;
      const docs = d?.engine?.documents;
      if (!r.ok || !d?.sessionId || !docs?.length) throw new Error("unavailable");
      setSessionId(d.sessionId);
      setJobs([]);
      show(docs);
      setIsSample(true);
      // no match score until the visitor sets needs, as for an upload (owner 2026-12-21)
      setNeeds(unsetNeeds());
      setPhase("done");
      remember(d.sessionId, true);
      setSample((x) => ({ ...x, busy: false }));
      go("results");
    } catch {
      if (seq !== readSeq.current) return;
      setSample((x) => ({ ...x, busy: false, error: "The sample comparison isn't available right now. Please try again later." }));
    }
  }, [show, go]);

  // A reload shows the saved results again: the session id is kept in this tab only
  // (sessionStorage; it is not authorization - the HttpOnly capability cookie is), and the
  // results come back from the server, saved with the session by /api/extract.
  useEffect(() => {
    if (!live) return;
    const id = recall();
    if (!id) return;
    let gone = false;
    fetch(`/api/results/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json().catch(() => null)) as { engine?: { documents?: V2Document[] } } | null;
        if (gone) return;
        const docs = r.ok ? d?.engine?.documents : undefined;
        if (!docs?.length) {
          // maybe still being read in the background: pick the reading up again
          const j = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
          const jd = (await j.json().catch(() => null)) as { jobs?: JobView[] } | null;
          if (gone) return;
          if (j.ok && jd?.jobs?.length) {
            const seq = ++readSeq.current;
            setSessionId(id);
            setJobs(jd.jobs);
            setPhase("reading");
            setScreen("reading");
            follow(id, seq).catch((e) => {
              if (seq !== readSeq.current) return;
              setReadError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
              setPhase("error");
            });
            return;
          }
          forget();
          return;
        }
        setSessionId(id);
        show(docs);
        if (recallSample(id)) setIsSample(true);
        setPhase("done");
        setScreen("results");
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [live, show, follow]);

  /* ---------- viewer ---------- */
  const viewerActions = useCallback(
    (model: typeof M, demo: boolean, pdfUrl: DemoActions["pdfUrl"], pdfNote: string): DemoActions => ({
      M: model,
      openSource: (planId, key, opener) => {
        viewerOpener.current = opener;
        setViewerState({ t: { kind: "src", planId, key }, demo });
      },
      openPdf: (docId, page, opener, about) => {
        viewerOpener.current = opener;
        setViewerState({ t: { kind: "pdf", docId, page, ...(about ?? {}) }, demo });
      },
      pdfUrl,
      pdfNote,
    }),
    [],
  );
  // The landing's example sheet is always the demo's own (labelled "Demo document").
  const demoActions = useMemo(
    () => viewerActions(demoM, true, demoPdfUrl, DEMO_PDF_NOTE),
    [viewerActions, demoM],
  );
  const actions: DemoActions = useMemo(() => {
    if (!live) return demoActions;
    const url = (docId: string, page: number) =>
      sessionId
        ? `/api/document/${encodeURIComponent(sessionId)}/${encodeURIComponent(docId)}/${encodeURIComponent(
            M.docById(docId).file,
          )}#page=${page}`
        : "about:blank";
    const report = sessionId
      ? async (planId: string, key: string, state: DemoState) =>
          (
            await fetch(`/api/reports/${encodeURIComponent(sessionId)}`, {
              method: "POST",
              credentials: "include",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ factKey: `${planId}|${key}`, state: SHOWN_STATE[state] }),
            }).catch(() => null)
          )?.ok === true
      : undefined;
    return { ...viewerActions(M, false, url, isSample ? "Sample document." : "Your uploaded document."), report };
  }, [live, demoActions, viewerActions, M, sessionId, isSample]);
  const closeViewer = useCallback(() => {
    setViewerState(null);
    pendingFocus.current = viewerOpener.current;
  }, []);

  /* ---------- sidebar + chat ---------- */
  const openPanel = (p: Panel, opener: HTMLElement | null) => {
    panelOpener.current[p] = opener;
    lastOpened.current = p;
    if (p == "sb") setSb(true);
    else setCh(true);
    pendingFocus.current = () => (p == "sb" ? sbCloseRef.current : chCloseRef.current);
  };
  const closePanel = useCallback((p: Panel) => {
    if (p == "sb") setSb(false);
    else setCh(false);
    if (lastOpened.current == p) lastOpened.current = null;
    // Focus returns to the button that opened it (the ☰ button / "Ask about your plans").
    pendingFocus.current = () =>
      (panelOpener.current[p]?.isConnected ? panelOpener.current[p] : null) ??
      (p == "sb" ? hambRef.current : askRef.current);
  }, []);

  // Move focus after the DOM has the target (opened panel, reappeared button, opener).
  useEffect(() => {
    const f = pendingFocus.current;
    if (!f) return;
    pendingFocus.current = null;
    const el = typeof f == "function" ? f() : f;
    if (el?.isConnected) el.focus();
  });

  // Esc closes the viewer first, then the panel that holds focus, then the last opened one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key != "Escape") return;
      if (viewer) {
        e.preventDefault();
        closeViewer();
        return;
      }
      if (screen != "results") return;
      const a = document.activeElement;
      let p: Panel | null = null;
      if (sb && sidebarRef.current?.contains(a)) p = "sb";
      else if (ch && chatRef.current?.contains(a)) p = "ch";
      else if (lastOpened.current && (lastOpened.current == "sb" ? sb : ch)) p = lastOpened.current;
      else if (sheets) p = sb ? "sb" : ch ? "ch" : null;
      if (p) {
        e.preventDefault();
        closePanel(p);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [viewer, screen, sb, ch, sheets, closeViewer, closePanel]);

  // Full-screen sheets and the viewer lock the page behind them.
  const locked = viewer != null || (screen == "results" && sheets && (sb || ch));
  useEffect(() => {
    if (!locked) return;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, [locked]);

  /* ---------- measurements: plan columns that fit, toolbar height for the sticky table header ---------- */
  useIsoLayoutEffect(() => {
    if (screen != "results") return;
    const m = mainRef.current;
    const tb = toolbarRef.current;
    if (!m || !tb) return;
    const measure = () => {
      setMainW(m.clientWidth);
      appRef.current?.style.setProperty("--tb", tb.offsetHeight + "px");
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(m);
    ro.observe(tb);
    return () => ro.disconnect();
  }, [screen]);

  // Changing the filter scrolls to the filter bar and flashes it once.
  useEffect(() => {
    if (!flashTick) return;
    const f = filterRef.current;
    if (!f) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tbh = toolbarRef.current?.offsetHeight ?? 0;
    window.scrollTo({ top: f.getBoundingClientRect().top + window.scrollY - tbh - 12, behavior: reduce ? "auto" : "smooth" });
    f.classList.remove(s.flash);
    void f.offsetWidth;
    f.classList.add(s.flash);
    const t = setTimeout(() => f.classList.remove(s.flash), 1000);
    return () => clearTimeout(t);
  }, [flashTick]);

  /* ---------- derived ---------- */
  const selected = M.selectedPlans(order, loaded, sel);
  const phone = mainW < 700;
  const cap = M.capacity(mainW);
  // Phone: two plan columns on screen, swipe for the rest. Wider: as many as fit (the demo's rule).
  const ids = phone ? selected : selected.slice(0, cap);
  const showNote =
    selected.length > cap
      ? phone
        ? `Showing ${cap} of ${selected.length} at a time — swipe the table for the others`
        : `Showing ${cap} of ${selected.length} — close the sidebar or chat to see all`
      : "";

  const modeLabel = selected.length == 1 ? "Your plan" : "Comparing plans";

  // Live, 2+ plans on screen: the engine compares exactly these plans (D-070). Until it
  // answers the screen says it is comparing; if it can't, it says so (fail closed).
  const idsKey = ids.join("|");
  const comparing = live && screen == "results" && ids.length > 1 && engineDocs != null && sessionId != null;
  useEffect(() => {
    if (!comparing || !engineDocs || !sessionId) return;
    const key = idsKey;
    const cached = compareCache.current.get(key);
    if (cached) {
      setCompared({ key, state: cached });
      return;
    }
    setCompared({ key, state: { status: "loading" } });
    let gone = false;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      let state: CompareState = { status: "unavailable" };
      const ask = async () => {
        const r = await fetch("/api/compare", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
          cache: "no-store",
          body: JSON.stringify({ sessionId, planIds: key.split("|") }),
        });
        return { r, d: (await r.json().catch(() => null)) as { comparison?: CompareView; state?: string } | null };
      };
      try {
        let { r, d } = await ask();
        // 202: the engine's server is starting (002 US2). Asked again once it is awake.
        for (let i = 0; r.status === 202 && i < 3; i++) {
          if (gone) return;
          setCompared({ key, state: { status: "waking" } });
          const engine = await waitForEngine({ signal: stop.signal });
          if (gone) return;
          if (engine !== "awake") {
            setCompared({ key, state: { status: "unavailable", asleep: true } });
            return;
          }
          ({ r, d } = await ask());
        }
        if (d?.state === "unavailable") state = { status: "unavailable", asleep: true };
        if (r.ok && d?.comparison) {
          state = { status: "ready", M: demoModel(bundleFromComparison(engineDocs, d.comparison)) };
          compareCache.current.set(key, state);
        }
      } catch {
        /* network or a malformed answer: couldn't compare */
      }
      if (!gone) setCompared({ key, state });
    }, 150);
    return () => {
      gone = true;
      stop.abort();
      clearTimeout(t);
    };
  }, [comparing, engineDocs, sessionId, idsKey, compareTick]);
  const compare: CompareState | undefined = comparing
    ? compared?.key == idsKey
      ? compared.state
      : { status: "loading" }
    : undefined;

  const togglePlan = (p: string) =>
    setSel((prev) => {
      const n = new Set(prev);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const toggleDoc = (docId: string) =>
    setSel((prev) => {
      const d = M.docById(docId);
      const on = d.plans.some((p) => prev.has(p));
      const n = new Set(prev);
      d.plans.forEach((p) => (on ? n.delete(p) : n.add(p)));
      return n;
    });
  const addDocument = () => {
    setAdding(true);
    setTimeout(() => {
      setLoaded((l) => (l.includes("travel") ? l : [...l, "travel"]));
      setAdding(false);
    }, 1500);
  };
  const changeCut = (c: DemoCut) => {
    setCut(c);
    setFlashTick((t) => t + 1);
  };

  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const counts = `${count(loaded.length, "document")}, ${count(selected.length, "plan")}`;
  return (
    <DemoContext.Provider value={actions}>
      <div className={s.root} data-demo-root>
        {!live && (
          <div className={s.strip}>
            <span className={s.demoLabel}>
              <FlaskConical size={12} aria-hidden />
              Demo data
            </span>
            <span>
              This is a demo with invented plans. Every page link opens a <b>demo PDF</b>, not a real insurance
              document.
            </span>
          </div>
        )}
        <header className={s.site}>
          <div className={s.siteIn}>
            <button type="button" className={s.brand} onClick={() => go("home")} aria-label="Insurance Simplified home">
              {/* eslint-disable-next-line @next/next/no-img-element -- the 30px logo needs no optimisation */}
              <img src="/insurance-simplified-icon.png" alt="" />
              <span className={s.wordmark}>
                Insurance<b>Simplified</b>
              </span>
            </button>
            <div className={s.topright}>
              <span className={s.tagline}>Document-first. Evidence-led.</span>
              <HeaderLinks accuracy={live} />
              {!live && (
                <span className={s.headerTag}>
                  <FlaskConical size={14} aria-hidden />
                  Demo data
                </span>
              )}
            </div>
          </div>
        </header>

        {screen == "home" && (
          <DemoContext.Provider value={demoActions}>
            <Landing go={go} live={live} sample={live ? { ...sample, onTry: trySample } : undefined} />
          </DemoContext.Provider>
        )}
        {screen == "upload" &&
          (live ? (
            <LiveUpload
              files={files}
              rejected={rejected}
              checking={checking > 0}
              consent={consent}
              cloudUploads={cloudUploads}
              uploadJudge={uploadJudge}
              reader={reader}
              readBefore={files.some((f) => readFiles.includes(f))}
              onAdd={async (added) => {
                setChecking((n) => n + 1);
                try {
                  const before = filesRef.current.length;
                  const r = await checkFilesDeep(filesRef.current, added, inspectPdf);
                  if (r.files.length > before) void wakeReader(); // an upload begins: the engine is needed soon
                  filesRef.current = r.files;
                  setFiles(r.files);
                  setRejected(r.rejected);
                } finally {
                  setChecking((n) => n - 1);
                }
              }}
              onRemove={(i) => setFiles((f) => f.filter((_, j) => j !== i))}
              onConsent={setConsent}
              onRead={read}
              go={go}
            />
          ) : (
            <UploadScreen go={go} />
          ))}
        {screen == "reading" &&
          (live ? (
            <LiveReading
              names={jobs.length ? jobs.map((j) => j.filename) : files.map((f) => f.name)}
              jobs={jobs}
              waking={queuedWaking}
              onCancel={cancelRead}
              phase={phase}
              error={readError}
              M={bundle ? M : null}
              incomplete={incomplete}
              busy={checksBusy}
              onResults={() => go("results")}
              onRetry={retryRead}
              onStartOver={() => go("upload")}
            />
          ) : (
            <ReadingScreen loaded={loaded} go={go} />
          ))}
        {screen == "find" && <FindDocuments country={ctry} onCountry={setCtry} onUpload={() => go("upload")} />}
        {screen == "results" && (!live || bundle) && (
          <div className={cx(s.app, !sb && s.nosb, !ch && s.noch)} ref={appRef}>
            {sb ? (
              <aside
                className={s.sidebar}
                aria-label="Documents and needs"
                ref={sidebarRef}
                {...(sheets ? { role: "dialog", "aria-modal": true } : {})}
              >
                <Sidebar
                  loaded={loaded}
                  sel={sel}
                  selected={selected}
                  adding={adding}
                  needs={needs}
                  closeRef={sbCloseRef}
                  onClose={() => closePanel("sb")}
                  onToggleDoc={toggleDoc}
                  onTogglePlan={togglePlan}
                  onAdd={addDocument}
                  addNote={
                    live
                      ? "Adding a document to these results isn't available yet. To compare more plans, start again with all the PDFs."
                      : undefined
                  }
                  onNeed={(i, patch) => setNeeds((n) => n.map((x, j) => (j == i ? { ...x, ...patch } : x)))}
                />
              </aside>
            ) : (
              <div />
            )}
            <div style={{ minWidth: 0 }}>
              <div className={s.toolbar} ref={toolbarRef}>
                <button
                  type="button"
                  className={s.hamb}
                  ref={hambRef}
                  aria-expanded={sb}
                  aria-label={`Documents and needs: ${counts}`}
                  onClick={(e) => (sb ? closePanel("sb") : openPanel("sb", e.currentTarget))}
                >
                  <Menu size={18} aria-hidden />
                  <span className={s.badge}>
                    {counts}
                  </span>
                </button>
                {!phone && (
                  <>
                    <span className={s.mode}>{modeLabel}</span>
                    <span className={cx(s.muted, s.small)} aria-live="polite">
                      {showNote}
                    </span>
                  </>
                )}
                <span className={s.toolBreak} aria-hidden />
                <span className={s.toolRight}>
                  <button type="button" className={s.quiet} aria-pressed={compact} onClick={() => setCompact((c) => !c)}>
                    {compact ? "Explained view" : "Compact view"}
                  </button>
                  <label className={cx(s.quiet, s.small)}>
                    Show
                    <select value={cut} onChange={(e) => changeCut(+e.target.value as DemoCut)}>
                      {TIERS.map((g) => (
                        <option key={g} value={g}>
                          {CUTN[g]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!ch && (
                    <button
                      type="button"
                      className={cx(s.btn, s.sm, s.askBtn)}
                      ref={askRef}
                      aria-label="Ask about your plans"
                      onClick={(e) => openPanel("ch", e.currentTarget)}
                    >
                      <MessageCircle size={16} aria-hidden />
                      <span className={s.askLabel}>Ask about your plans</span>
                    </button>
                  )}
                </span>
              </div>
              <main className={cx(s.main, compact && s.compact)} ref={mainRef}>
                {phone && (
                  <div className={s.phoneHead}>
                    <span className={s.mode}>{modeLabel}</span>
                    <span className={cx(s.muted, s.small)} aria-live="polite">
                      {showNote}
                    </span>
                  </div>
                )}
                {live && incomplete && <ChecksNotice busy={checksBusy} />}
                {showUploadNoAiNote({ live, isSample, cloudUploads: resultsAi }) && <UploadNoAiNotice />}
                <ResultsMain
                  ids={ids}
                  needs={needs}
                  cut={cut}
                  swipe={phone && ids.length > 1}
                  animateGauges
                  filterRef={filterRef}
                  onShowEverything={() => changeCut(3)}
                  onMove={(id, dir) => setOrder((o) => M.movePlan(o, selected, id, dir))}
                  onOpenSidebar={(opener) => openPanel("sb", opener)}
                  liveDrafts={live}
                  compare={compare}
                  onRetryCompare={() => setCompareTick((t) => t + 1)}
                />
              </main>
            </div>
            {ch ? (
              <aside
                className={s.chat}
                aria-label="Ask about your plans"
                ref={chatRef}
                {...(sheets ? { role: "dialog", "aria-modal": true } : {})}
              >
                <ChatPanel
                  selected={selected}
                  log={log}
                  suggestions={chat.suggestions
                    .map((text, i) => ({ text, i }))
                    .filter(({ text }) => !live || !/Gold plan/.test(text))}
                  suggestionsClosed={suggestionsClosed}
                  onSuggestions={setSuggestionsClosed}
                  closeRef={chCloseRef}
                  onClose={() => closePanel("ch")}
                  onAsk={(i) =>
                    live && sessionId
                      ? void askChat(sessionId, chat.suggestions[i], selected).then((e) => setLog((l) => [...l, e]))
                      : setLog((l) => [...l, chat.ask(i, selected)])
                  }
                  onTyped={(q) =>
                    // uploaded documents: the server's V2 chat (WP10) over the session's saved facts
                    live && sessionId
                      ? void askChat(sessionId, q, selected).then((e) => setLog((l) => [...l, e]))
                      : setLog((l) => [...l, chat.typed(q, selected)])
                  }
                />
              </aside>
            ) : (
              <div />
            )}
          </div>
        )}
        {viewer && (
          <DemoContext.Provider value={viewer.demo ? demoActions : actions}>
            <PdfViewer target={viewer.t} onClose={closeViewer} />
          </DemoContext.Provider>
        )}
      </div>
    </DemoContext.Provider>
  );
}

const SESSION_KEY = "insurance-simplified:v2-session";
// Which session in this tab came from "Try a sample plan": a display choice only
// (which needs the screen opens with), never authorization - the capability cookie is.
const SAMPLE_KEY = "insurance-simplified:v2-sample";
function remember(id: string, sample = false) {
  try {
    sessionStorage.setItem(SESSION_KEY, id);
    if (sample) sessionStorage.setItem(SAMPLE_KEY, id);
    else sessionStorage.removeItem(SAMPLE_KEY);
  } catch {
    /* storage blocked: a reload starts over */
  }
}
function recall(): string | null {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}
function recallSample(id: string): boolean {
  try {
    return sessionStorage.getItem(SAMPLE_KEY) === id;
  } catch {
    return false;
  }
}
function forget() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SAMPLE_KEY);
  } catch {
    /* nothing to forget */
  }
}
