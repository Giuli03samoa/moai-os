import { z } from "zod";
import { db } from "@/server/db";
import { audit } from "@/server/audit";
import { consumeChallenge, signedPayload, verifyDeviceSignature } from "@/server/auth/device-key";
import { json, sameOrigin } from "@/server/auth/device-http";
import { clientIp, createSession } from "@/server/auth/session";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), challenge: z.string().max(100), signature: z.string().max(200) });

/**
 * Touch ID sign-in. The key lives in the Secure Enclave and every signature needs Touch ID (or the
 * Mac password), so this is possession + user verification: the session starts already
 * two-factor verified. `forget: true` tells the app to delete a key the server no longer knows.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origine non consentita." }, 403);
  const ip = (await clientIp()) ?? "unknown";
  if (!rateLimit(`device-login:${ip}`, 20, 15 * 60_000).ok) return json({ error: "Troppi tentativi. Riprova tra qualche minuto." }, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Richiesta non valida." }, 400);
  const { fingerprint, challenge, signature } = parsed.data;

  if (!(await consumeChallenge(challenge, "login"))) return json({ error: "Richiesta scaduta: riprova." }, 400);

  const key = await db.deviceKey.findUnique({ where: { fingerprint }, include: { user: true, organization: true } });
  if (!key || key.revokedAt || key.user.deletedAt || key.organization.deletedAt) {
    await audit({ action: "auth.login_device_failed", ip, metadata: { reason: key ? "revoked" : "unknown_key" } });
    return json({ error: "Touch ID non è più attivo per questo Mac. Accedi con email e password e riattivalo da Impostazioni.", forget: true }, 401);
  }
  const membership = await db.membership.findUnique({ where: { userId_organizationId: { userId: key.userId, organizationId: key.organizationId } } });
  if (!membership || !key.user.mfaEnabledAt) {
    await audit({ organizationId: key.organizationId, userId: key.userId, action: "auth.login_device_failed", ip, metadata: { reason: "no_membership_or_mfa" } });
    return json({ error: "Accedi con email e password.", forget: true }, 401);
  }
  if (!verifyDeviceSignature(key.publicKey, signedPayload("login", challenge), signature)) {
    await audit({ organizationId: key.organizationId, userId: key.userId, action: "auth.login_device_failed", ip, metadata: { reason: "bad_signature", key: key.name } });
    return json({ error: "Firma non valida. Accedi con email e password." }, 401);
  }

  await createSession(key.userId, key.organizationId, { mfaVerified: true });
  await db.user.update({ where: { id: key.userId }, data: { lastLoginAt: new Date() } });
  await db.deviceKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  await audit({ organizationId: key.organizationId, userId: key.userId, action: "auth.login_device", entityType: "DeviceKey", entityId: key.id, ip, metadata: { key: key.name } });
  return json({ ok: true });
}
