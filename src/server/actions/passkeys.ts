"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { db } from "../db";
import { audit } from "../audit";
import { decrypt } from "../crypto";
import { rateLimit } from "../rate-limit";
import { hasRole, requireAuth } from "../auth/session";
import { verifyTotp } from "../auth/totp";
import { consumeChallenge, saveChallenge } from "../auth/device-key";
import { PASSKEY_RP_NAME, deviceNameFromUserAgent, onPasskeyHost, passkeyConfig } from "../auth/passkey";

/** Step 1: re-confirm the person with the authenticator code, then hand out the passkey options. */
export async function startPasskeyAction(code: string): Promise<{ options?: PublicKeyCredentialCreationOptionsJSON; error?: string }> {
  const auth = await requireAuth();
  const cfg = passkeyConfig();
  if (!cfg || !(await onPasskeyHost())) return { error: "Face ID si attiva aprendo MOAI OS dall'indirizzo del telefono (Tailscale)." };
  if (!rateLimit(`passkey-register:${auth.userId}`, 8, 10 * 60_000).ok) return { error: "Troppi tentativi. Attendi qualche minuto." };
  const user = await db.user.findUniqueOrThrow({ where: { id: auth.userId } });
  if (!user.totpSecretEnc || !verifyTotp(decrypt(user.totpSecretEnc), String(code ?? ""))) {
    await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.passkey_register_failed", metadata: { reason: "bad_totp" } });
    return { error: "Codice non valido. Usa il codice a 6 cifre dell'app di autenticazione." };
  }
  const existing = await db.passkey.findMany({ where: { userId: auth.userId, revokedAt: null }, select: { credentialId: true } });
  const options = await generateRegistrationOptions({
    rpName: PASSKEY_RP_NAME,
    rpID: cfg.rpID,
    userName: user.email,
    userDisplayName: user.name ?? user.email,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.credentialId })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(options.challenge, "passkey-register", auth.userId);
  return { options };
}

/** Step 2: the phone has created the passkey with Face ID; verify it and store the public key. */
export async function finishPasskeyAction(response: RegistrationResponseJSON): Promise<{ ok?: true; name?: string; error?: string }> {
  const auth = await requireAuth();
  const cfg = passkeyConfig();
  if (!cfg) return { error: "Face ID non è configurato." };
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: (c) => consumeChallenge(c, "passkey-register", auth.userId),
      expectedOrigin: cfg.origin,
      expectedRPID: cfg.rpID,
      requireUserVerification: true,
    });
  } catch {
    verification = null;
  }
  if (!verification?.verified) {
    await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.passkey_register_failed", metadata: { reason: "not_verified" } });
    return { error: "Non sono riuscito a verificare Face ID su questo dispositivo. Riprova." };
  }
  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  if (await db.passkey.findUnique({ where: { credentialId: credential.id } })) return { error: "Face ID è già attivo su questo dispositivo." };
  const name = deviceNameFromUserAgent((await headers()).get("user-agent"));
  const pk = await db.passkey.create({
    data: {
      userId: auth.userId,
      organizationId: auth.organizationId,
      name,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? [],
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      rpId: cfg.rpID,
    },
  });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.passkey_registered", entityType: "Passkey", entityId: pk.id, metadata: { name } });
  revalidatePath("/settings");
  return { ok: true, name };
}

export async function revokePasskeyAction(formData: FormData) {
  const auth = await requireAuth();
  const id = String(formData.get("id") ?? "");
  const pk = await db.passkey.findFirst({ where: { id, organizationId: auth.organizationId, revokedAt: null } });
  if (!pk || (pk.userId !== auth.userId && !hasRole(auth.role, "ADMIN"))) redirect("/settings?error=" + encodeURIComponent("Dispositivo non trovato."));
  await db.passkey.update({ where: { id: pk.id }, data: { revokedAt: new Date() } });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.passkey_revoked", entityType: "Passkey", entityId: pk.id, metadata: { name: pk.name } });
  redirect("/settings?notice=" + encodeURIComponent(`Face ID disattivato per «${pk.name}».`));
}
