import "server-only";
import { headers } from "next/headers";

/**
 * Face ID / Touch ID sign-in from a browser with a WebAuthn passkey (the iPhone over Tailscale).
 *
 * The private key never leaves the phone's keychain and every use needs Face ID, so a passkey
 * sign-in is possession + user verification: the session starts already two-factor verified,
 * like the Touch ID key of the desktop app. A passkey is bound to one web address
 * (PASSKEY_ORIGIN): if that address changes, passkeys stop working and the person signs in with
 * email, password and code, then activates Face ID again.
 */
export const PASSKEY_RP_NAME = "MOAI OS";

export function passkeyConfig(): { origin: string; rpID: string } | null {
  const raw = process.env.PASSKEY_ORIGIN?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    return { origin: u.origin, rpID: u.hostname };
  } catch {
    return null;
  }
}

/** True when the current request arrived through the passkey address (Face ID only works there). */
export async function onPasskeyHost(): Promise<boolean> {
  const cfg = passkeyConfig();
  if (!cfg) return false;
  const h = await headers();
  return (h.get("x-forwarded-host") ?? h.get("host")) === cfg.rpID;
}

/** Short device name from the browser, shown in Settings next to each passkey. */
export function deviceNameFromUserAgent(ua: string | null): string {
  if (!ua) return "Dispositivo";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac (browser)";
  if (/Android/.test(ua)) return "Android";
  return "Dispositivo";
}
