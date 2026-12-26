// The database signature (app/lib/db/aws-signature.ts) against AWS's own signer, and where the
// role's short-lived access comes from.
import { createHash, createHmac } from "node:crypto";
import { SignatureV4 } from "@smithy/signature-v4";
import { afterEach, describe, expect, it, vi } from "vitest";
import { awsCredentials, AwsCredentialsError, resetAwsCredentials, signRequest } from "@/app/lib/db/aws-signature";

const CRED = { accessKeyId: "TESTACCESSKEY", secretAccessKey: "test-secret-not-real", sessionToken: "test-session" };
const SCOPE = { region: "us-east-2", service: "amplifygen3" };
const NOW = new Date("2026-12-26T12:34:56.789Z");

class Sha256 {
  private h;
  constructor(key?: unknown) {
    this.h = key ? createHmac("sha256", Buffer.from(key as Uint8Array)) : createHash("sha256");
  }
  update(d: string | Uint8Array) {
    this.h.update(d);
  }
  async digest() {
    return new Uint8Array(this.h.digest());
  }
  reset() {}
}

describe("signRequest", () => {
  it.each([
    ["GET", `https://a.example/rest/sessions?id=in.(%22a%22,%22b%22)&select=id,status&x=a%2Bb%20c*'&created_at=lt.2026-12-25T00%3A00%3A00.000Z`, { prefer: "return=minimal" }, ""],
    ["POST", "https://a.example/rest/rpc/ops_counter_hit", { "content-type": "application/json" }, '{"p_key":"é"}'],
  ])("%s gives the same signature as AWS's own signer", async (method, address, headers, body) => {
    const url = new URL(address);
    const theirs = (await new SignatureV4({ credentials: CRED, ...SCOPE, sha256: Sha256 as never, uriEscapePath: false }).sign(
      { method, protocol: "https:", hostname: url.hostname, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: { ...headers, host: url.host }, body } as never,
      { signingDate: NOW },
    )) as unknown as { headers: Record<string, string> };
    const ours = await signRequest({ method, url: address, headers: headers as Record<string, string>, body }, CRED, SCOPE, NOW);
    expect(ours.authorization).toBe(theirs.headers.authorization);
    expect(JSON.stringify(ours)).not.toContain(CRED.secretAccessKey);
  });
});

describe("awsCredentials", () => {
  afterEach(() => resetAwsCredentials());
  const env = { AWS_CONTAINER_CREDENTIALS_FULL_URI: "http://127.0.0.1:1/role", AWS_CONTAINER_AUTHORIZATION_TOKEN: "t" };
  const reply = (minutes: number) =>
    vi.fn(async () => Response.json({ AccessKeyId: "A", SecretAccessKey: "B", Token: "C", Expiration: new Date(Date.now() + minutes * 60_000).toISOString() }));

  it("asks the address AWS names, once, and again shortly before the access ends", async () => {
    const fresh = reply(60);
    expect(await awsCredentials(env, fresh)).toMatchObject({ accessKeyId: "A", secretAccessKey: "B", sessionToken: "C" });
    await awsCredentials(env, fresh);
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(fresh).toHaveBeenCalledWith(env.AWS_CONTAINER_CREDENTIALS_FULL_URI, expect.objectContaining({ headers: { authorization: "t" } }));
    resetAwsCredentials();
    const ending = reply(4);
    await awsCredentials(env, ending);
    await awsCredentials(env, ending);
    expect(ending).toHaveBeenCalledTimes(2);
  });

  it("takes the role's access from the environment, and refuses a stored key (no session token)", async () => {
    const role = { AWS_ACCESS_KEY_ID: "A", AWS_SECRET_ACCESS_KEY: "B", AWS_SESSION_TOKEN: "C" };
    expect(await awsCredentials(role)).toEqual({ accessKeyId: "A", secretAccessKey: "B", sessionToken: "C" });
    const f = reply(60);
    await expect(awsCredentials({ ...env, ...role, AWS_SESSION_TOKEN: undefined }, f)).rejects.toThrow(AwsCredentialsError);
    expect(f).not.toHaveBeenCalled();
  });

  it("fails without a word about why: no address, a refusal, a network error", async () => {
    await expect(awsCredentials({})).rejects.toThrow(AwsCredentialsError);
    const secret = "http://inside.example/token";
    for (const f of [async () => new Response(secret, { status: 500 }), async () => Promise.reject(new Error(secret))]) {
      const err = await awsCredentials(env, f).catch((e: Error) => e);
      expect(err).toBeInstanceOf(AwsCredentialsError);
      expect(String(err)).not.toContain(secret);
    }
  });
});
