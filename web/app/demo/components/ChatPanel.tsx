"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { CircleAlert, SendHorizontal, X } from "lucide-react";
import s from "../demo.module.css";
import type { ChatEntry } from "../lib/demo-chat";
import { PdfButton, SourceButton, cx, useDemo } from "./shared";

export interface ChatPanelProps {
  selected: string[];
  log: ChatEntry[];
  /** Suggested questions with their index in the router's list. */
  suggestions: { text: string; i: number }[];
  /** The suggested questions closed with their X, to leave more room for the answers. */
  suggestionsClosed: boolean;
  onSuggestions: (closed: boolean) => void;
  closeRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onAsk: (i: number) => void;
  onTyped: (q: string) => void;
  /** Example in the empty question box (live: no demo plan names). */
  placeholder?: string;
}

export function ChatPanel(p: ChatPanelProps) {
  const { M } = useDemo();
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const l = logRef.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [p.log.length]);

  return (
    <>
      <div className={s.chHead}>
        <div>
          <h2 style={{ fontSize: 19 }}>Ask about your plans</h2>
          <div className={s.muted} style={{ fontSize: 12 }}>
            Answering only from: {p.selected.map(M.nm).join(", ") || "—"}
          </div>
        </div>
        <button type="button" className={s.quiet} onClick={p.onClose} ref={p.closeRef} aria-label="Close chat">
          Close <X size={14} aria-hidden />
        </button>
      </div>
      <div className={s.chLog} ref={logRef} aria-live="polite">
        {p.log.length ? (
          p.log.map((m, i) => (
            <div key={i}>
              <div className={cx(s.msg, s.me)}>{m.question}</div>
              <div className={cx(s.msg, s.bot)}>
                {/* what a term means vs what this plan says: set apart in colour (owner 2026-12-09) */}
                <span className={cx(s.tag, m.tag === "General info" ? s.tagGeneral : /document|verified/i.test(m.tag) && s.tagDocs)}>{m.tag}</span>
                <div>
                  {m.lines.map((line, j) => (
                    <div key={j}>
                      {line.map((seg, n) =>
                        "src" in seg ? (
                          <SourceButton key={n} id={seg.src[0]} k={seg.src[1]} label={seg.label} />
                        ) : "pdf" in seg ? (
                          <PdfButton key={n} docId={seg.pdf[0]} page={seg.pdf[1]} label={seg.label} />
                        ) : seg.strong ? (
                          <b key={n}>{seg.text}</b>
                        ) : (
                          <span key={n}>{seg.text}</span>
                        ),
                      )}
                    </div>
                  ))}
                </div>
                {m.see && <SourceButton id={m.see[0]} k={m.see[1]} label="See the page" />}
              </div>
            </div>
          ))
        ) : (
          <div className={cx(s.muted, s.small)}>
            Answers come from the plans you selected, with page links.{!p.suggestionsClosed && " Try a question below."}
          </div>
        )}
      </div>
      <div className={s.chIn}>
        {p.suggestionsClosed ? (
          <button type="button" className={s.suggShow} onClick={() => p.onSuggestions(false)}>
            Show suggested questions
          </button>
        ) : (
          <>
            <div className={s.suggHead}>
              <span>Suggested questions</span>
              <button
                type="button"
                aria-label="Close suggested questions"
                onClick={() => {
                  p.onSuggestions(true);
                  inputRef.current?.focus();
                }}
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            <div className={s.sugg}>
              {p.suggestions.map(({ text, i }) => (
                <button type="button" key={text} onClick={() => p.onAsk(i)}>
                  {text}
                </button>
              ))}
            </div>
          </>
        )}
        <form
          className={s.chForm}
          onSubmit={(e) => {
            e.preventDefault();
            const v = q.trim();
            if (!v) {
              setErr("Type a question first.");
              return;
            }
            p.onTyped(v);
            setQ("");
          }}
        >
          <input
            ref={inputRef}
            value={q}
            placeholder={p.placeholder ?? "Ask one full question"}
            aria-label="Your question"
            aria-invalid={err ? true : undefined}
            aria-describedby="demo-chat-err"
            onChange={(e) => {
              setQ(e.target.value);
              setErr("");
            }}
          />
          <button className={cx(s.btn, s.sm)} type="submit">
            <SendHorizontal size={16} aria-hidden />
            Ask
          </button>
        </form>
        <div id="demo-chat-err" className={s.errorText} role="alert">
          {err && (
            <>
              <CircleAlert size={14} aria-hidden />
              {err}
            </>
          )}
        </div>
      </div>
    </>
  );
}
