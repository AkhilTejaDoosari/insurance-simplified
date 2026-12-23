// TESTS ONLY: Supabase Storage's REST API in memory (the calls the app makes): create-only
// POST, GET, DELETE, folder listing in pages, bulk delete, server-side copy, and a one-time
// upload address (write-once, valid 2 hours). A missing object is HTTP 400 "NoSuchKey".

export const SUPABASE_TEST_CONFIG = { url: "https://storage.example", serviceKey: "test-secret", bucket: "test-bucket" };

const MISSING = () => new Response(JSON.stringify({ error: "not_found", code: "NoSuchKey" }), { status: 400 });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

export class FakeSupabaseStorage {
  readonly objects = new Map<string, { bytes: Uint8Array; type: string }>();
  requests = 0;
  /** Every request answers this status, with a body that names the key and address. */
  failStatus = 0;
  /** Every request fails like a dead network, with an error that holds the address. */
  offline = false;
  nowMs = Date.now();

  readonly fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    this.requests++;
    const url = new URL(String(input));
    if (this.offline) throw new TypeError(`fetch failed: ${url.href}`);
    if (this.failStatus) return new Response(`denied ${url.href}`, { status: this.failStatus });
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const base = "/storage/v1/object/";
    const path = decodeURIComponent(url.pathname.slice(base.length));
    const bucket = `${SUPABASE_TEST_CONFIG.bucket}/`;
    const signed = `upload/sign/${bucket}`;

    if (path.startsWith(signed) && method === "PUT") {
      const key = path.slice(signed.length);
      const [forKey, until] = (url.searchParams.get("token") ?? "").split("|");
      if (forKey !== key || !(Number(until) > this.nowMs)) return new Response("", { status: 400 });
      return this.write(key, init, headers, false);
    }
    if (headers.get("authorization") !== `Bearer ${SUPABASE_TEST_CONFIG.serviceKey}`) return new Response("", { status: 401 });
    if (path.startsWith(signed)) {
      const key = path.slice(signed.length);
      const token = encodeURIComponent(`${key}|${this.nowMs + 2 * 60 * 60 * 1000}`);
      return json({ url: `/object/${signed}${key}?token=${token}` });
    }
    if (path === "copy") {
      const { sourceKey, destinationKey } = JSON.parse(String(init.body)) as Record<string, string>;
      const source = this.objects.get(sourceKey);
      if (!source) return MISSING();
      if (this.objects.has(destinationKey)) return new Response("", { status: 409 });
      this.objects.set(destinationKey, source);
      return json({});
    }
    if (path === `list/${SUPABASE_TEST_CONFIG.bucket}`) {
      const { prefix, limit, offset } = JSON.parse(String(init.body)) as { prefix: string; limit: number; offset: number };
      const entries = new Map<string, string | null>();
      for (const key of this.objects.keys()) {
        if (!key.startsWith(`${prefix}/`)) continue;
        const [name, ...deeper] = key.slice(prefix.length + 1).split("/");
        entries.set(name, deeper.length ? null : `id-${name}`);
      }
      const all = [...entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, id]) => ({ name, id }));
      return json(all.slice(offset, offset + limit));
    }
    if (path === SUPABASE_TEST_CONFIG.bucket && method === "DELETE") {
      const { prefixes } = JSON.parse(String(init.body)) as { prefixes: string[] };
      return json(prefixes.filter((k) => this.objects.delete(k)).map((name) => ({ name })));
    }
    const key = path.slice(bucket.length);
    if (method === "POST") return this.write(key, init, headers, headers.get("x-upsert") === "true");
    const found = this.objects.get(key);
    if (!found) return MISSING();
    if (method === "DELETE") {
      this.objects.delete(key);
      return json({});
    }
    return new Response(found.bytes as unknown as BodyInit, { headers: { "content-type": found.type } });
  };

  private async write(key: string, init: RequestInit, headers: Headers, upsert: boolean): Promise<Response> {
    if (this.objects.has(key) && !upsert) return new Response("", { status: 409 });
    const bytes = new Uint8Array(await new Response(init.body).arrayBuffer());
    this.objects.set(key, { bytes, type: headers.get("content-type") ?? "" });
    return json({});
  }
}
