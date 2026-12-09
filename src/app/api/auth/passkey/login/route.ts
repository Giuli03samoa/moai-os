import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, AuthenticatorTransport } from "@simplewebauthn/server";
import { db } from "@/server/db";
import { audit } from "@/server/audit";
import { consumeChallenge } from "@/server/auth/device-key";
import { json, sameOrigin } from "@/server/auth/device-http";
import { passkeyConfig } from "@/server/auth/passkey";
import { clientIp, createSession } from "@/server/auth/session";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Face ID sign-in: verifies the passkey signature and starts an already two-factor session. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origine non consentita." }, 403);
  const cfg = passkeyConfig();
  if (!cfg) return json({ error: "Face ID non è configurato." }, 404);
  const ip = (await clientIp()) ?? "unknown";
  if (!rateLimit(`passkey-login:${ip}`, 20, 15 * 60_000).ok) return json({ error: "Troppi tentativi. Riprova tra qualche minuto." }, 429);
  const body = (await req.json().catch(() => null)) as AuthenticationResponseJSON | null;
  if (!body || typeof body.id !== "string" || body.id.length > 1400 || !body.response) return json({ error: "Richiesta non valida." }, 400);

  const pk = await db.passkey.findUnique({ where: { credentialId: body.id }, include: { user: true, organization: true } });
  if (!pk || pk.revokedAt || pk.rpId !== cfg.rpID || pk.user.deletedAt || pk.organization.deletedAt) {
    await audit({ action: "auth.login_passkey_failed", ip, metadata: { reason: pk ? "revoked" : "unknown_passkey" } });
    return json({ error: "Face ID non è attivo per questo dispositivo. Accedi con email e password e riattivalo da Impostazioni." }, 401);
  }
  const membership = await db.membership.findUnique({ where: { userId_organizationId: { userId: pk.userId, organizationId: pk.organizationId } } });
  if (!membership || !pk.user.mfaEnabledAt) {
    await audit({ organizationId: pk.organizationId, userId: pk.userId, action: "auth.login_passkey_failed", ip, metadata: { reason: "no_membership_or_mfa" } });
    return json({ error: "Accedi con email e password." }, 401);
  }
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge: (c) => consumeChallenge(c, "passkey-login"),
      expectedOrigin: cfg.origin,
      expectedRPID: cfg.rpID,
      credential: { id: pk.credentialId, publicKey: new Uint8Array(pk.publicKey), counter: pk.counter, transports: pk.transports as AuthenticatorTransport[] },
      requireUserVerification: true,
    });
  } catch {
    verification = null;
  }
  if (!verification?.verified) {
    await audit({ organizationId: pk.organizationId, userId: pk.userId, action: "auth.login_passkey_failed", ip, metadata: { reason: "bad_signature", passkey: pk.name } });
    return json({ error: "Face ID non riuscito. Riprova o accedi con email e password." }, 401);
  }

  await db.passkey.update({ where: { id: pk.id }, data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() } });
  await createSession(pk.userId, pk.organizationId, { mfaVerified: true });
  await db.user.update({ where: { id: pk.userId }, data: { lastLoginAt: new Date() } });
  await audit({ organizationId: pk.organizationId, userId: pk.userId, action: "auth.login_passkey", entityType: "Passkey", entityId: pk.id, ip, metadata: { passkey: pk.name } });
  return json({ ok: true });
}
