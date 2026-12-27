// Opens a PDF in a process of its own and ends that process at a time or memory limit, so a PDF made to
// use up memory or time can never take the site down with it. The process gets the file and three limits:
// no keys, no database, none of the site's settings.
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { RawTextItem } from "@/app/lib/pdf/layout-tables";

const MB = 1024 * 1024;
/** Most memory the reading process may hold. The largest real plan needs far less. */
const MAX_MEMORY = 700 * MB;
/** Most JavaScript memory (a part of the above), kept by Node itself. */
const MAX_HEAP_MB = 512;
/** Longest answer taken: well above what MAX_TEXT_WEIGHT allows. */
const MAX_ANSWER = 128 * MB;
/** PDFs opened at the same time by one server; the others wait their turn. */
const AT_ONCE = 2;
/** Files that may wait for that, and for how long. After it the visitor is asked to try again. */
const MAX_WAITING = 20;
const MAX_WAIT_MS = 30_000;

export interface RawPage {
  items: RawTextItem[];
  /** Set for pages with little text only. */
  images?: boolean | "failed";
}
export type ChildAnswer =
  /** `until`: when the time for this file is over, for the work that follows. */
  | { pages: RawPage[]; until: number }
  | { refused: "encrypted" | "over-page-limit" | "over-size-limit" }
  | { failed: string };

const run = promisify(execFile);

/** Memory a process holds now: from the system's own list on Linux, from `ps` on a Mac. */
async function memoryOf(pid: number): Promise<number> {
  try {
    const held = /^VmRSS:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/status`, "latin1"));
    return held ? Number(held[1]) * 1024 : 0;
  } catch {
    if (process.platform === "linux") return 0; // it has just ended
    return run("ps", ["-o", "rss=", "-p", String(pid)]).then(({ stdout }) => Number(stdout) * 1024 || 0, () => 0);
  }
}

let open = 0;
const waiting: (() => void)[] = [];
/** Waits for a free place. False: none came in time, or too many wait already. */
async function turn(): Promise<boolean> {
  if (open < AT_ONCE) {
    open++;
    return true;
  }
  if (waiting.length >= MAX_WAITING) return false;
  return new Promise<boolean>((resolve) => {
    const go = () => {
      clearTimeout(clock);
      resolve(true); // takes over the place of the one that ended
    };
    const clock = setTimeout(() => {
      waiting.splice(waiting.indexOf(go), 1);
      resolve(false);
    }, MAX_WAIT_MS);
    waiting.push(go);
  });
}
function leave(): void {
  const next = waiting.shift();
  if (next) next();
  else open--;
}

export async function readInChild(
  bytes: Uint8Array,
  limits: { ms: number; maxPages: number; maxWeight: number; sparseChars: number },
): Promise<ChildAnswer> {
  if (!(await turn())) return { failed: "busy" };
  try {
    return await readOnce(bytes, limits);
  } finally {
    leave();
  }
}

function readOnce(bytes: Uint8Array, { ms, ...limits }: Parameters<typeof readInChild>[1]): Promise<ChildAnswer> {
  const until = Date.now() + ms;
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${MAX_HEAP_MB}`, path.join(process.cwd(), "app/lib/pdf/read-child.mjs"), JSON.stringify(limits)],
      { stdio: ["pipe", "pipe", "ignore"], env: { NODE_ENV: "production" } },
    );
    const parts: Buffer[] = [];
    let size = 0;
    let over = false;
    const end = (answer: ChildAnswer) => {
      if (over) return;
      over = true;
      clearTimeout(clock);
      clearInterval(watch);
      child.kill("SIGKILL");
      resolve(answer);
    };
    const tooMuch = () => end({ refused: "over-size-limit" });
    const clock = setTimeout(tooMuch, ms);
    const watch = setInterval(() => {
      if (child.pid) void memoryOf(child.pid).then((held) => held > MAX_MEMORY && tooMuch());
    }, 50);
    child.on("error", (err) => end({ failed: (err as NodeJS.ErrnoException).code ?? "start" }));
    child.stdin.on("error", () => undefined); // it ended before the whole file was handed over
    child.stdout.on("data", (part: Buffer) => {
      size += part.length;
      if (size > MAX_ANSWER) tooMuch();
      else if (!over) parts.push(part);
    });
    child.on("close", (code, signal) => {
      if (over) return;
      // Out of memory ends Node with SIGABRT (134 behind a shell); the system itself uses SIGKILL.
      if (signal === "SIGABRT" || signal === "SIGKILL" || code === 134) return tooMuch();
      if (code !== 0) return end({ failed: `exit ${code ?? signal}` });
      try {
        end(unpack(JSON.parse(Buffer.concat(parts).toString("utf8")), until));
      } catch {
        end({ failed: "answer" });
      }
    });
    child.stdin.end(bytes);
  });
}

type PackedItem = [str: string, eol: 0 | 1, transform: number[], width: number];
type Packed = { refused: "encrypted" | "over-page-limit" | "over-size-limit" } | { pages: { items: PackedItem[]; images?: boolean | "failed" }[] };

function unpack(packed: Packed, until: number): ChildAnswer {
  if ("refused" in packed) return packed;
  return {
    until,
    pages: packed.pages.map(({ items, images }) => ({
      items: items.map(([str, eol, transform, width]) => ({ str, hasEOL: eol === 1, transform, width })),
      images,
    })),
  };
}
