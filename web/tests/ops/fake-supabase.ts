// TESTS ONLY: an in-memory PostgREST (the subset the session routes, deletion and expiry
// sweep use) and an in-memory object store. Synthetic rows only, never document text.
import type { ObjectStore } from "@/app/lib/storage/objects";

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

/** Filters: eq, neq, lt, in.(...), is.null, not.is.null; plus select (ignored), order,
 *  limit. Methods: GET, POST (insert), PATCH, DELETE. `failures` holds "<METHOD> <table>"
 *  labels that fail once with a 500. Every request is appended to `log`. */
export function fakePostgrest(tables: Tables, log: string[] = [], failures: Set<string> = new Set()) {
  const test = (row: Row, col: string, expr: string): boolean => {
    const v = row[col];
    if (expr === "is.null") return v === null || v === undefined;
    if (expr === "not.is.null") return v !== null && v !== undefined;
    if (expr.startsWith("eq.")) return String(v) === expr.slice(3);
    if (expr.startsWith("neq.")) return String(v) !== expr.slice(4);
    if (expr.startsWith("lt.")) return v !== null && v !== undefined && String(v) < expr.slice(3);
    const inMatch = /^in\.\((.*)\)$/.exec(expr);
    if (inMatch) return inMatch[1].split(",").map((x) => x.replace(/^"|"$/g, "")).includes(String(v));
    throw new Error(`fake PostgREST: unsupported filter ${col}=${expr}`);
  };
  const matches = (row: Row, params: URLSearchParams) =>
    [...params.entries()].every(([col, expr]) => ["select", "order", "limit", "on_conflict"].includes(col) || test(row, col, expr));

  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const method = init?.method ?? "GET";
    const label = `${method} ${table}`;
    if (failures.has(label)) {
      failures.delete(label);
      log.push(`${label} (failed)`);
      return new Response("", { status: 500 });
    }
    const rows = tables[table];
    if (!rows) return new Response("", { status: 404 });
    log.push(label);
    const body = init?.body ? (JSON.parse(String(init.body)) as Row | Row[]) : undefined;
    if (method === "GET") {
      let out = rows.filter((r) => matches(r, url.searchParams));
      const order = url.searchParams.get("order");
      if (order) {
        const [col, dir] = order.split(".");
        out = [...out].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (dir === "desc" ? -1 : 1));
      }
      const limit = Number(url.searchParams.get("limit") ?? "");
      if (Number.isInteger(limit) && limit > 0) out = out.slice(0, limit);
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (method === "POST") {
      rows.push(...(Array.isArray(body) ? body : [body ?? {}]));
      return new Response(null, { status: 201 });
    }
    if (method === "PATCH") {
      for (const r of rows) if (matches(r, url.searchParams)) Object.assign(r, body);
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE") {
      tables[table] = rows.filter((r) => !matches(r, url.searchParams));
      return new Response(null, { status: 204 });
    }
    return new Response("", { status: 405 });
  };
}

/** In-memory object store with the prefix operations of app/lib/ops/session-objects.ts
 *  (`PrefixObjects`: folders, keys, remove), like Supabase Storage's list + bulk delete.
 *  `failRemoves` makes that many `remove` calls throw. */
export class MemoryObjects implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  failDeletes = 0;
  failRemoves = 0;
  async folders(prefix: string, limit: number): Promise<string[]> {
    const names = new Set<string>();
    for (const k of this.objects.keys()) {
      if (!k.startsWith(`${prefix}/`)) continue;
      const rest = k.slice(prefix.length + 1).split("/");
      if (rest.length > 1) names.add(rest[0]);
    }
    return [...names].sort().slice(0, limit);
  }
  async keys(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((k) => k.startsWith(`${prefix}/`));
  }
  async remove(keys: string[]): Promise<number> {
    if (this.failRemoves > 0) {
      this.failRemoves--;
      throw new Error("storage unavailable (test)");
    }
    let n = 0;
    for (const k of keys) if (this.objects.delete(k)) n++;
    return n;
  }
  async put(key: string, bytes: Uint8Array) {
    this.objects.set(key, bytes);
  }
  async get(key: string) {
    return this.objects.get(key);
  }
  async exists(key: string) {
    return this.objects.has(key);
  }
  async delete(key: string) {
    if (this.failDeletes > 0) {
      this.failDeletes--;
      throw new Error("storage unavailable (test)");
    }
    return this.objects.delete(key);
  }
  keysOf(sessionId: string): string[] {
    return [...this.objects.keys()].filter((k) => k.startsWith(`sessions/${sessionId}/`));
  }
}
