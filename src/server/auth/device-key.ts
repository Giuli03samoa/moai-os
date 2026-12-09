import { createPublicKey, verify } from "crypto";
import { db } from "../db";
import { randomToken, sha256Hex } from "../crypto";

/**
 * Touch ID sign-in for the desktop app.
 *
 * The app creates a P-256 key inside the Mac's Secure Enclave (protected by Touch ID or the Mac
 * password) and signs `moai-os:<purpose>:<challenge>`. The native side builds that string itself,
 * so the web page can never make the key sign anything else. Challenges are random, single use
 * and expire after two minutes.
 */
export type ChallengePurpose = "login" | "register" | "passkey-login" | "passkey-register";
const CHALLENGE_TTL_MS = 2 * 60_000;

export function signedPayload(purpose: ChallengePurpose, challenge: string): Buffer {
  return Buffer.from(`moai-os:${purpose}:${challenge}`, "utf8");
}

/** Returns the canonical SPKI (base64) and its fingerprint, or null if it is not a P-256 public key. */
export function parsePublicKey(spkiBase64: string): { spki: string; fingerprint: string } | null {
  try {
    const der = Buffer.from(spkiBase64, "base64");
    if (der.length < 60 || der.length > 200) return null;
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null;
    const canonical = key.export({ format: "der", type: "spki" });
    return { spki: canonical.toString("base64"), fingerprint: sha256Hex(canonical) };
  } catch {
    return null;
  }
}

/** ECDSA P-256 / SHA-256 with a DER-encoded signature (CryptoKit `derRepresentation`). */
export function verifyDeviceSignature(spkiBase64: string, payload: Buffer, signatureBase64: string): boolean {
  try {
    const sig = Buffer.from(signatureBase64, "base64");
    if (sig.length < 8 || sig.length > 80) return false;
    const key = createPublicKey({ key: Buffer.from(spkiBase64, "base64"), format: "der", type: "spki" });
    return verify("sha256", payload, { key, dsaEncoding: "der" }, sig);
  } catch {
    return false;
  }
}

export async function issueChallenge(purpose: ChallengePurpose, userId?: string): Promise<string> {
  const challenge = randomToken(32);
  await db.authChallenge.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 60 * 60_000) } } });
  await db.authChallenge.create({ data: { challenge, purpose, userId: userId ?? null, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) } });
  return challenge;
}

/** Stores a challenge generated elsewhere (the WebAuthn library builds its own), with the same TTL. */
export async function saveChallenge(challenge: string, purpose: ChallengePurpose, userId?: string): Promise<void> {
  await db.authChallenge.create({ data: { challenge, purpose, userId: userId ?? null, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) } });
}

/** Marks the challenge used. True only the first time, before it expires, for the same purpose (and user). */
export async function consumeChallenge(challenge: string, purpose: ChallengePurpose, userId?: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(challenge)) return false;
  const r = await db.authChallenge.updateMany({
    where: { challenge, purpose, usedAt: null, expiresAt: { gt: new Date() }, ...(userId ? { userId } : {}) },
    data: { usedAt: new Date() },
  });
  return r.count === 1;
}
