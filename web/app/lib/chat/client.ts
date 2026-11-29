/**
 * Browser side of the V2 chat: asks POST /api/chat for the session's selected plans and
 * turns the answer into the chat drawer's entry (route tag, lines, page links). The
 * answer's words come from the server; nothing here interprets them.
 */
import type { ChatEntry, ChatSegment } from "@/app/demo/lib/demo-chat";
import type { ChatPiece } from "./answer";

interface ChatResponse {
  tag?: string;
  lines?: ChatPiece[][];
  citations?: { documentId: string; page: number }[];
  error?: { message?: string };
}

const BUSY = "The chat is busy right now. Please try again in a minute.";

export async function askChat(sessionId: string, question: string, planIds: string[]): Promise<ChatEntry> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ sessionId, question, planIds }),
    });
  } catch {
    return { question, tag: "Couldn't answer", lines: [[{ text: "The chat couldn't be reached. Please try again." }]] };
  }
  const body = (await res.json().catch(() => null)) as ChatResponse | null;
  if (!res.ok || !body?.tag || !body.lines) {
    const text = res.status === 429 || res.status === 503 ? BUSY : (body?.error?.message ?? "The chat couldn't answer. Please try again.");
    return { question, tag: "Couldn't answer", lines: [[{ text }]] };
  }
  const cites = body.citations ?? [];
  const lines: ChatSegment[][] = body.lines.map((line) =>
    line.map((p): ChatSegment => {
      if ("cite" in p) {
        const c = cites[p.cite];
        return c ? { pdf: [c.documentId, c.page], label: p.label } : { text: "" };
      }
      return { text: p.text, strong: p.strong };
    }),
  );
  return { question, tag: body.tag, lines };
}
