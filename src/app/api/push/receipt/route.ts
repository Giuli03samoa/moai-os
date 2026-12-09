import { z } from "zod";
import { db } from "@/server/db";
import { audit } from "@/server/audit";
import { json, sameOrigin } from "@/server/auth/device-http";
import { clientIp } from "@/server/auth/session";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ endpoint: z.string().url().max(1000), tag: z.string().max(80), status: z.enum(["shown", "error"]), error: z.string().max(300).optional() });

/**
 * The service worker reports here whether a push was shown on the device, so a notification that
 * Apple delivered but the phone did not display can be diagnosed. The endpoint itself identifies the
 * device (it is an unguessable URL known only to the device and to MOAI OS); no session is needed,
 * because notifications also arrive after the session has expired.
 */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origine non consentita." }, 403);
  const ip = (await clientIp()) ?? "unknown";
  if (!rateLimit(`push-receipt:${ip}`, 60, 15 * 60_000).ok) return json({ error: "Troppe richieste." }, 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Richiesta non valida." }, 400);
  const sub = await db.pushSubscription.findUnique({ where: { endpoint: parsed.data.endpoint } });
  if (!sub) return json({ ok: false }, 404);
  await audit({ organizationId: sub.organizationId, userId: sub.userId, action: parsed.data.status === "shown" ? "push.shown" : "push.show_failed", entityType: "PushSubscription", entityId: sub.id, metadata: { tag: parsed.data.tag, ...(parsed.data.error ? { error: parsed.data.error } : {}) } });
  return json({ ok: true });
}
