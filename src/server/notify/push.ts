import webpush from "web-push";
import type { AlertSeverity } from "@prisma/client";
import { db } from "../db";

/**
 * Web Push to the phones and browsers that turned notifications on (Impostazioni → Notifiche).
 * The payload is encrypted end-to-end by the protocol; the push service (Apple, Google, Mozilla)
 * only relays it. Subscriptions the push service reports as gone (404/410) are deleted.
 */

export type PushAlert = { dedupeKey: string; severity: AlertSeverity; title: string; body: string; href?: string | null };
export type PushMessage = { title: string; body: string; url: string; tag: string; urgent?: boolean };

const RANK: Record<AlertSeverity, number> = { INFO: 0, WARNING: 1, CRITICAL: 2 };
export const severityAtLeast = (s: AlertSeverity, min: AlertSeverity) => RANK[s] >= RANK[min];

/** Push services a subscription may point to: the server POSTs to this URL, so nothing else is accepted. */
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export function pushPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

function configured(): boolean {
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: subject } = process.env;
  if (!pub || !priv || !subject) return false;
  webpush.setVapidDetails(subject, pub, priv);
  return true;
}

type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, opts: { TTL: number; urgency: "high" | "normal"; topic?: string }) => Promise<unknown>;
let sender: Sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
/** Tests only. */
export function __setPushSender(s: Sender | null) {
  sender = s ?? ((sub, payload, opts) => webpush.sendNotification(sub, payload, opts));
}

/** One notification per alert; more than three at once become a single summary, so the phone is not flooded. */
export function alertMessages(alerts: PushAlert[]): PushMessage[] {
  const label = (s: AlertSeverity) => (s === "CRITICAL" ? "Avviso critico" : "Avviso");
  if (alerts.length > 3) {
    const critical = alerts.filter((a) => a.severity === "CRITICAL").length;
    return [{ title: `MOAI OS · ${alerts.length} nuovi avvisi`, body: alerts.slice(0, 4).map((a) => a.title).join(" · "), url: "/alerts", tag: "alerts.summary", urgent: critical > 0 }];
  }
  return alerts.map((a) => ({ title: `MOAI OS · ${label(a.severity)}`, body: a.title, url: a.href || "/alerts", tag: a.dedupeKey, urgent: a.severity === "CRITICAL" }));
}

async function deliver(sub: { id: string; endpoint: string; p256dh: string; auth: string }, msg: PushMessage): Promise<boolean> {
  try {
    await sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(msg), { TTL: 12 * 3600, urgency: msg.urgent ? "high" : "normal", topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 32) });
    await db.pushSubscription.update({ where: { id: sub.id }, data: { lastSuccessAt: new Date(), lastError: null, failureCount: 0 } });
    return true;
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) {
      await db.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
    } else {
      await db.pushSubscription.update({ where: { id: sub.id }, data: { lastError: `${status ?? ""} ${(e as Error).message}`.trim().slice(0, 300), failureCount: { increment: 1 } } }).catch(() => {});
    }
    return false;
  }
}

/** Sends new or escalated alerts to every subscribed device of the organization, honouring each device's level. */
export async function pushAlerts(organizationId: string, alerts: PushAlert[]): Promise<number> {
  if (!alerts.length || !configured()) return 0;
  const subs = await db.pushSubscription.findMany({ where: { organizationId, user: { deletedAt: null } } });
  let sent = 0;
  for (const sub of subs) {
    const mine = alerts.filter((a) => severityAtLeast(a.severity, sub.minSeverity));
    for (const msg of alertMessages(mine)) if (await deliver(sub, msg)) sent++;
  }
  return sent;
}

export async function sendTestPush(subscriptionId: string): Promise<{ ok: boolean; error?: string }> {
  if (!configured()) return { ok: false, error: "Chiavi VAPID mancanti nel file .env del server." };
  const sub = await db.pushSubscription.findUnique({ where: { id: subscriptionId } });
  if (!sub) return { ok: false, error: "Dispositivo non trovato." };
  const ok = await deliver(sub, { title: "MOAI OS", body: "Notifiche attive: qui arriveranno gli avvisi.", url: "/alerts", tag: "test" });
  if (ok) return { ok: true };
  const after = await db.pushSubscription.findUnique({ where: { id: subscriptionId }, select: { lastError: true } });
  return { ok: false, error: after ? after.lastError ?? "Invio non riuscito." : "Il dispositivo non è più iscritto: riattiva le notifiche." };
}
