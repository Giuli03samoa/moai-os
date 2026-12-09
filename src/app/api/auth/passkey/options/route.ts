import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { saveChallenge } from "@/server/auth/device-key";
import { json, sameOrigin } from "@/server/auth/device-http";
import { passkeyConfig } from "@/server/auth/passkey";
import { clientIp } from "@/server/auth/session";
import { rateLimit } from "@/server/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Single-use options for a Face ID sign-in. No user is named: the phone offers its own passkey. */
export async function POST(req: Request) {
  if (!sameOrigin(req)) return json({ error: "Origine non consentita." }, 403);
  const cfg = passkeyConfig();
  if (!cfg) return json({ error: "Face ID non è configurato." }, 404);
  const ip = (await clientIp()) ?? "unknown";
  if (!rateLimit(`passkey-options:${ip}`, 30, 15 * 60_000).ok) return json({ error: "Troppi tentativi. Riprova tra qualche minuto." }, 429);
  const options = await generateAuthenticationOptions({ rpID: cfg.rpID, userVerification: "required", allowCredentials: [] });
  await saveChallenge(options.challenge, "passkey-login");
  return json({ options });
}
