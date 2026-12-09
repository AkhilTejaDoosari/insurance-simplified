"use client";

import { useEffect, useRef, useState } from "react";
import { boxToCssRect, type CssRect, type EvidenceBox } from "@/app/lib/pdf/evidence-box";
import s from "../demo.module.css";

/** One page of the original PDF drawn with pdf.js on a canvas, with the engine's stored
 *  evidence box highlighted (owner item 4, 2026-12-09). Same approach as the frozen
 *  `/view` renderer (`app/components/PdfEvidenceViewer.tsx`): the package's own worker, no
 *  CDN, no rewriting of the PDF. The rectangle comes only from `box`; when the page cannot
 *  be drawn, or the box does not lie on it, `onFail` is called and the caller shows the
 *  original PDF with "Look for ..." instead - never a rectangle in a guessed place. */
export function PdfBoxPage({
  url,
  page,
  box,
  label,
  onFail,
}: {
  /** The PDF's address, without a `#page=` fragment. */
  url: string;
  page: number;
  box: EvidenceBox;
  label: string;
  onFail: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const [rect, setRect] = useState<CssRect | null>(null);
  const { x0, y0, x1, y1 } = box;

  useEffect(() => {
    let cancelled = false;
    setRect(null);
    let destroy: (() => Promise<void>) | null = null;
    (async () => {
      try {
        // loaded only when a box is shown: the results screen does not carry pdf.js otherwise
        const pdfjs = await import("pdfjs-dist");
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const task = pdfjs.getDocument({ url, password: "" });
        destroy = () => task.destroy();
        const pdf = await task.promise;
        if (cancelled) return;
        if (page < 1 || page > pdf.numPages) throw new Error("page not in document");
        const pdfPage = await pdf.getPage(page);
        if (cancelled) return;
        const wrap = wrapRef.current;
        const canvas = canvasRef.current;
        if (!wrap || !canvas) return;
        // the shown page (its rotation applied), in points: the box's own frame
        const shown = pdfPage.getViewport({ scale: 1 });
        const cssWidth = Math.max(280, wrap.clientWidth);
        const scale = cssWidth / shown.width;
        const r = boxToCssRect({ x0, y0, x1, y1 }, { width: shown.width, height: shown.height }, scale);
        if (!r) throw new Error("box not on this page");
        const out = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: scale * out });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / out)}px`;
        canvas.style.height = `${Math.floor(viewport.height / out)}px`;
        await pdfPage.render({ canvas, viewport }).promise;
        if (cancelled) return;
        setRect(r);
      } catch {
        if (!cancelled) failRef.current();
      } finally {
        void destroy?.().catch(() => undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, page, x0, y0, x1, y1]);

  useEffect(() => {
    if (rect) markRef.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [rect]);

  return (
    <div className={s.vbox} data-testid="pdf-box-page" data-box-state={rect ? "ready" : "loading"} aria-busy={!rect}>
      {!rect && <p className={s.vboxNote}>Opening page {page}…</p>}
      <div ref={wrapRef} className={s.vboxPage}>
        <canvas ref={canvasRef} role="img" aria-label={label} style={{ visibility: rect ? "visible" : "hidden" }} />
        {rect && (
          <div
            ref={markRef}
            className={s.vboxMark}
            data-testid="evidence-box"
            aria-hidden
            style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
          />
        )}
      </div>
    </div>
  );
}
