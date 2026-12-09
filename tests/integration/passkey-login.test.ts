import { createHash, generateKeyPairSync, sign, type KeyObject } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The route runs outside a Next request here: stand in for its cookie jar and request headers.
const jar = new Map<string, string>();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar.has(n) ? { value: jar.get(n) } : undefined), set: (n: string, v: string) => void jar.set(n, v), delete: (n: string) => void jar.delete(n) }),
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": "100.64.0.9", "x-forwarded-proto": "https" }),
}));

const ORIGIN = "https://moai-test.tail0000.ts.net";
const RP_ID = "moai-test.tail0000.ts.net";
process.env.PASSKEY_ORIGIN = ORIGIN;

import { db } from "@/server/db";
import { sha256Hex } from "@/server/crypto";
import { passkeyConfig } from "@/server/auth/passkey";
import { POST as optionsRoute } from "@/app/api/auth/passkey/options/route";
import { POST as loginRoute } from "@/app/api/auth/passkey/login/route";
import { makeOrg, makeUser } from "./helpers";

const b64url = (b: Buffer) => b.toString("base64url");
const post = (url: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${url}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

/** COSE_Key for an ES256 public key, hand-encoded in CBOR (map of 5). */
function coseKey(publicKey: KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url");
  const y = Buffer.from(jwk.y!, "base64url");
  return Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), x, Buffer.from([0x22, 0x58, 0x20]), y]);
}

/** A software authenticator: what the iPhone returns after Face ID. */
function assertion(privateKey: KeyObject, credId: Buffer, challenge: string, opts: { counter?: number; origin?: string; uv?: boolean } = {}) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: opts.origin ?? ORIGIN, crossOrigin: false }));
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(opts.counter ?? 1);
  const authData = Buffer.concat([createHash("sha256").update(RP_ID).digest(), Buffer.from([opts.uv === false ? 0x01 : 0x05]), counter]);
  const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientDataJSON).digest()]), { key: privateKey, dsaEncoding: "der" });
  return { id: b64url(credId), rawId: b64url(credId), type: "public-key", clientExtensionResults: {}, response: { authenticatorData: b64url(authData), clientDataJSON: b64url(clientDataJSON), signature: b64url(signature) } };
}

async function setup() {
  const org = await makeOrg();
  const user = await makeUser(org.id);
  await db.user.update({ where: { id: user.id }, data: { mfaEnabledAt: new Date() } });
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const credId = Buffer.from(sha256Hex(user.id + Math.random()), "hex");
  const pk = await db.passkey.create({ data: { userId: user.id, organizationId: org.id, name: "iPhone", credentialId: b64url(credId), publicKey: new Uint8Array(coseKey(publicKey)), counter: 0, transports: ["internal"], rpId: RP_ID } });
  return { user, pk, privateKey, credId };
}

async function challenge(): Promise<string> {
  const r = await optionsRoute(post("/api/auth/passkey/options"));
  expect(r.status).toBe(200);
  return ((await r.json()) as { options: { challenge: string; rpId: string } }).options.challenge;
}

describe("Face ID (passkey) sign-in", () => {
  beforeEach(() => jar.clear());

  it("reads the phone address from PASSKEY_ORIGIN and refuses plain http", () => {
    expect(passkeyConfig()).toEqual({ origin: ORIGIN, rpID: RP_ID });
    const prev = process.env.PASSKEY_ORIGIN;
    process.env.PASSKEY_ORIGIN = "http://moai-test.tail0000.ts.net";
    expect(passkeyConfig()).toBeNull();
    process.env.PASSKEY_ORIGIN = prev;
  });

  it("opens an already two-factor session, once per challenge", async () => {
    const { user, pk, privateKey, credId } = await setup();
    const c = await challenge();
    const ok = await loginRoute(post("/api/auth/passkey/login", assertion(privateKey, credId, c, { counter: 7 })));
    expect(ok.status).toBe(200);
    const session = await db.session.findUniqueOrThrow({ where: { tokenHash: sha256Hex(jar.get("moai_session")!) } });
    expect(session.userId).toBe(user.id);
    expect(session.mfaVerified).toBe(true);
    const after = await db.passkey.findUniqueOrThrow({ where: { id: pk.id } });
    expect(after.counter).toBe(7);
    expect(after.lastUsedAt).toBeInstanceOf(Date);
    expect(await db.auditLog.count({ where: { userId: user.id, action: "auth.login_passkey" } })).toBe(1);

    // The same signed challenge cannot be replayed.
    jar.clear();
    const replay = await loginRoute(post("/api/auth/passkey/login", assertion(privateKey, credId, c, { counter: 8 })));
    expect(replay.status).toBe(401);
    expect(jar.has("moai_session")).toBe(false);
  });

  it("refuses another key, a revoked passkey, missing Face ID and other origins", async () => {
    const { pk, privateKey, credId } = await setup();
    const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    expect((await loginRoute(post("/api/auth/passkey/login", assertion(other, credId, await challenge())))).status).toBe(401);
    expect((await loginRoute(post("/api/auth/passkey/login", assertion(privateKey, credId, await challenge(), { uv: false })))).status).toBe(401);
    expect((await loginRoute(post("/api/auth/passkey/login", assertion(privateKey, credId, await challenge(), { origin: "https://evil.example" })))).status).toBe(401);
    expect((await loginRoute(post("/api/auth/passkey/login", assertion(privateKey, credId, await challenge()), "https://evil.example"))).status).toBe(403);
    await db.passkey.update({ where: { id: pk.id }, data: { revokedAt: new Date() } });
    expect((await loginRoute(post("/api/auth/passkey/login", assertion(privateKey, credId, await challenge())))).status).toBe(401);
    expect(jar.has("moai_session")).toBe(false);
  });
});
