import { issueChallenge } from "@/server/auth/device-key";
import { json, sameOrigin } from "@/server/auth/device-http";
import { clientIp } from "@/server/auth/session";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Single-use challenge for a Touch ID sign-in. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origine non consentita." }, 403);
  const ip = (await clientIp()) ?? "unknown";
  if (!rateLimit(`device-challenge:${ip}`, 30, 15 * 60_000).ok) return json({ error: "Troppi tentativi. Riprova tra qualche minuto." }, 429);
  return json({ challenge: await issueChallenge("login") });
}
