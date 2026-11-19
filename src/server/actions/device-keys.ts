"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { decrypt } from "../crypto";
import { rateLimit } from "../rate-limit";
import { hasRole, requireAuth } from "../auth/session";
import { verifyTotp } from "../auth/totp";
import { consumeChallenge, issueChallenge, parsePublicKey, signedPayload, verifyDeviceSignature } from "../auth/device-key";

/** Step 1: re-confirm the person with the authenticator code, then hand out a registration challenge. */
export async function startDeviceKeyAction(code: string): Promise<{ challenge?: string; error?: string }> {
  const auth = await requireAuth();
  if (!rateLimit(`device-register:${auth.userId}`, 8, 10 * 60_000).ok) return { error: "Troppi tentativi. Attendi qualche minuto." };
  const user = await db.user.findUniqueOrThrow({ where: { id: auth.userId } });
  if (!user.totpSecretEnc || !verifyTotp(decrypt(user.totpSecretEnc), String(code ?? ""))) {
    await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.device_register_failed", metadata: { reason: "bad_totp" } });
    return { error: "Codice non valido. Usa il codice a 6 cifre dell'app di autenticazione." };
  }
  return { challenge: await issueChallenge("register", auth.userId) };
}

const Finish = z.object({ challenge: z.string().max(100), publicKey: z.string().max(400), signature: z.string().max(200), name: z.string().max(80) });

/** Step 2: the app has created the key and signed the challenge with Touch ID; store the public key. */
export async function finishDeviceKeyAction(input: z.infer<typeof Finish>): Promise<{ ok?: true; error?: string }> {
  const auth = await requireAuth();
  const parsed = Finish.safeParse(input);
  if (!parsed.success) return { error: "Dati non validi." };
  const { challenge, publicKey, signature } = parsed.data;
  if (!(await consumeChallenge(challenge, "register", auth.userId))) return { error: "Richiesta scaduta: riprova." };
  const pk = parsePublicKey(publicKey);
  if (!pk || !verifyDeviceSignature(pk.spki, signedPayload("register", challenge), signature)) {
    await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.device_register_failed", metadata: { reason: "bad_signature" } });
    return { error: "Non sono riuscito a verificare la chiave di questo Mac." };
  }
  if (await db.deviceKey.findUnique({ where: { fingerprint: pk.fingerprint } })) return { error: "Questa chiave è già registrata." };
  const name = parsed.data.name.trim().slice(0, 80) || "Mac";
  const key = await db.deviceKey.create({ data: { userId: auth.userId, organizationId: auth.organizationId, name, fingerprint: pk.fingerprint, publicKey: pk.spki } });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.device_registered", entityType: "DeviceKey", entityId: key.id, metadata: { name } });
  revalidatePath("/settings");
  return { ok: true };
}

export async function revokeDeviceKeyAction(formData: FormData) {
  const auth = await requireAuth();
  const id = String(formData.get("id") ?? "");
  const key = await db.deviceKey.findFirst({ where: { id, organizationId: auth.organizationId, revokedAt: null } });
  if (!key || (key.userId !== auth.userId && !hasRole(auth.role, "ADMIN"))) redirect("/settings?error=" + encodeURIComponent("Dispositivo non trovato."));
  await db.deviceKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "auth.device_revoked", entityType: "DeviceKey", entityId: key.id, metadata: { name: key.name } });
  redirect("/settings?notice=" + encodeURIComponent(`Touch ID disattivato per «${key.name}».`));
}
