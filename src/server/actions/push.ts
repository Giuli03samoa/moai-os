"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "../db";
import { audit } from "../audit";
import { rateLimit } from "../rate-limit";
import { requireAuth } from "../auth/session";
import { deviceNameFromUserAgent } from "../auth/passkey";
import { isAllowedPushEndpoint, sendTestPush } from "../notify/push";

const SubscriptionInput = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

/** Saves this browser's push subscription for the signed-in person (re-subscribing the same device updates it). */
export async function savePushSubscriptionAction(input: unknown): Promise<{ ok?: true; id?: string; error?: string }> {
  const auth = await requireAuth();
  if (!rateLimit(`push-subscribe:${auth.userId}`, 10, 10 * 60_000).ok) return { error: "Troppi tentativi. Attendi qualche minuto." };
  const parsed = SubscriptionInput.safeParse(input);
  if (!parsed.success || !isAllowedPushEndpoint(parsed.data.endpoint)) return { error: "Iscrizione alle notifiche non valida." };
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  const name = deviceNameFromUserAgent(ua ?? "");
  const { endpoint, keys } = parsed.data;
  const sub = await db.pushSubscription.upsert({
    where: { endpoint },
    create: { userId: auth.userId, organizationId: auth.organizationId, name, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent: ua },
    update: { userId: auth.userId, organizationId: auth.organizationId, name, p256dh: keys.p256dh, auth: keys.auth, userAgent: ua, lastError: null, failureCount: 0 },
  });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "push.subscribed", entityType: "PushSubscription", entityId: sub.id, metadata: { name } });
  revalidatePath("/settings");
  return { ok: true, id: sub.id };
}

async function ownSubscription(formData: FormData) {
  const auth = await requireAuth();
  const id = String(formData.get("id") ?? "");
  const sub = await db.pushSubscription.findFirst({ where: { id, userId: auth.userId, organizationId: auth.organizationId } });
  if (!sub) redirect("/settings?pushError=" + encodeURIComponent("Dispositivo non trovato.") + "#notifiche");
  return { auth, sub };
}

export async function testPushAction(formData: FormData) {
  const { auth, sub } = await ownSubscription(formData);
  if (!rateLimit(`push-test:${auth.userId}`, 6, 10 * 60_000).ok) redirect("/settings?pushError=" + encodeURIComponent("Troppe prove: attendi qualche minuto.") + "#notifiche");
  const r = await sendTestPush(sub.id);
  redirect(`/settings?${r.ok ? "pushNotice" : "pushError"}=` + encodeURIComponent(r.ok ? `Notifica di prova inviata a «${sub.name}».` : `Prova non riuscita: ${r.error}`) + "#notifiche");
}

export async function setPushLevelAction(formData: FormData) {
  const { auth, sub } = await ownSubscription(formData);
  const level = formData.get("level") === "CRITICAL" ? "CRITICAL" : "WARNING";
  await db.pushSubscription.update({ where: { id: sub.id }, data: { minSeverity: level } });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "push.level", entityType: "PushSubscription", entityId: sub.id, metadata: { level } });
  redirect("/settings?pushNotice=" + encodeURIComponent(level === "CRITICAL" ? `«${sub.name}» riceverà solo gli avvisi critici.` : `«${sub.name}» riceverà gli avvisi critici e quelli da guardare.`) + "#notifiche");
}

export async function removePushAction(formData: FormData) {
  const { auth, sub } = await ownSubscription(formData);
  await db.pushSubscription.delete({ where: { id: sub.id } });
  await audit({ organizationId: auth.organizationId, userId: auth.userId, action: "push.removed", entityType: "PushSubscription", entityId: sub.id, metadata: { name: sub.name } });
  redirect("/settings?pushNotice=" + encodeURIComponent(`Notifiche disattivate per «${sub.name}».`) + "#notifiche");
}
