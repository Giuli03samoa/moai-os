import { generateKeyPairSync, sign } from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The route runs outside a Next request here: stand in for its cookie jar and request headers.
const jar = new Map<string, string>();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar.has(n) ? { value: jar.get(n) } : undefined), set: (n: string, v: string) => void jar.set(n, v), delete: (n: string) => void jar.delete(n) }),
  headers: async () => new Headers({ "user-agent": "vitest", "x-forwarded-for": "127.0.0.1" }),
}));

import { db } from "@/server/db";
import { sha256Hex } from "@/server/crypto";
import { parsePublicKey, signedPayload } from "@/server/auth/device-key";
import { POST as challengeRoute } from "@/app/api/auth/device/challenge/route";
import { POST as loginRoute } from "@/app/api/auth/device/login/route";
import { makeOrg, makeUser } from "./helpers";

const ORIGIN = "http://localhost:3000";
const post = (url: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${url}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function setup() {
  const org = await makeOrg();
  const user = await makeUser(org.id);
  await db.user.update({ where: { id: user.id }, data: { mfaEnabledAt: new Date() } });
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pk = parsePublicKey(publicKey.export({ format: "der", type: "spki" }).toString("base64"))!;
  const key = await db.deviceKey.create({ data: { userId: user.id, organizationId: org.id, name: "Mac di prova", fingerprint: pk.fingerprint, publicKey: pk.spki } });
  const signLogin = (challenge: string) => sign("sha256", signedPayload("login", challenge), { key: privateKey, dsaEncoding: "der" }).toString("base64");
  return { org, user, key, signLogin };
}

async function challenge() {
  const r = await challengeRoute(post("/api/auth/device/challenge"));
  return ((await r.json()) as { challenge: string }).challenge;
}

describe("Touch ID sign-in", () => {
  beforeEach(() => jar.clear());

  it("opens an already two-factor session, once per challenge", async () => {
    const { user, key, signLogin } = await setup();
    const c = await challenge();
    const ok = await loginRoute(post("/api/auth/device/login", { fingerprint: key.fingerprint, challenge: c, signature: signLogin(c) }));
    expect(ok.status).toBe(200);
    const token = jar.get("moai_session")!;
    const session = await db.session.findUniqueOrThrow({ where: { tokenHash: sha256Hex(token) } });
    expect(session.userId).toBe(user.id);
    expect(session.mfaVerified).toBe(true);
    expect((await db.deviceKey.findUniqueOrThrow({ where: { id: key.id } })).lastUsedAt).toBeInstanceOf(Date);
    expect(await db.auditLog.count({ where: { userId: user.id, action: "auth.login_device" } })).toBe(1);

    // Replaying the same signed challenge does not work.
    jar.clear();
    const replay = await loginRoute(post("/api/auth/device/login", { fingerprint: key.fingerprint, challenge: c, signature: signLogin(c) }));
    expect(replay.status).toBe(400);
    expect(jar.has("moai_session")).toBe(false);
  });

  it("refuses a wrong signature, a revoked key and other origins", async () => {
    const { key, signLogin } = await setup();
    const c1 = await challenge();
    const bad = await loginRoute(post("/api/auth/device/login", { fingerprint: key.fingerprint, challenge: c1, signature: signLogin("x".repeat(43)) }));
    expect(bad.status).toBe(401);
    expect(jar.has("moai_session")).toBe(false);

    await db.deviceKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
    const c2 = await challenge();
    const revoked = await loginRoute(post("/api/auth/device/login", { fingerprint: key.fingerprint, challenge: c2, signature: signLogin(c2) }));
    expect(revoked.status).toBe(401);
    expect(((await revoked.json()) as { forget?: boolean }).forget).toBe(true);
    expect(jar.has("moai_session")).toBe(false);

    expect((await challengeRoute(post("/api/auth/device/challenge", undefined, "https://evil.example"))).status).toBe(403);
    expect((await loginRoute(post("/api/auth/device/login", {}, "https://evil.example"))).status).toBe(403);
  });
});
