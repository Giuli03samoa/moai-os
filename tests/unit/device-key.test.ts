import { generateKeyPairSync, sign } from "crypto";
import { describe, expect, it } from "vitest";
import { parsePublicKey, signedPayload, verifyDeviceSignature } from "@/server/auth/device-key";

function p256() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return { spki: publicKey.export({ format: "der", type: "spki" }).toString("base64"), privateKey };
}
const sigOf = (privateKey: ReturnType<typeof p256>["privateKey"], data: Buffer) => sign("sha256", data, { key: privateKey, dsaEncoding: "der" }).toString("base64");

describe("Touch ID device keys", () => {
  it("accepts only P-256 public keys and fingerprints them stably", () => {
    const k = p256();
    const a = parsePublicKey(k.spki);
    expect(a?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(parsePublicKey(k.spki)?.fingerprint).toBe(a?.fingerprint);
    const ed = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).toString("base64");
    expect(parsePublicKey(ed)).toBeNull();
    const p384 = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey.export({ format: "der", type: "spki" }).toString("base64");
    expect(parsePublicKey(p384)).toBeNull();
    expect(parsePublicKey("not a key")).toBeNull();
  });

  it("verifies a signature over the exact payload and purpose only", () => {
    const k = p256();
    const sig = sigOf(k.privateKey, signedPayload("login", "abcdefghijklmnopqrstuvwxyz"));
    expect(verifyDeviceSignature(k.spki, signedPayload("login", "abcdefghijklmnopqrstuvwxyz"), sig)).toBe(true);
    expect(verifyDeviceSignature(k.spki, signedPayload("register", "abcdefghijklmnopqrstuvwxyz"), sig)).toBe(false);
    expect(verifyDeviceSignature(k.spki, signedPayload("login", "abcdefghijklmnopqrstuvwxyZ"), sig)).toBe(false);
    expect(verifyDeviceSignature(p256().spki, signedPayload("login", "abcdefghijklmnopqrstuvwxyz"), sig)).toBe(false);
    expect(verifyDeviceSignature(k.spki, signedPayload("login", "abcdefghijklmnopqrstuvwxyz"), "AAAA")).toBe(false);
  });
});
