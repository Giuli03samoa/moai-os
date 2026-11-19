/**
 * Browser side of the Touch ID sign-in. Only the MOAI OS desktop app exposes the native bridge
 * (`window.webkit.messageHandlers.moaiAuth`); in a normal browser every helper returns null.
 */
type Bridge = { postMessage(msg: Record<string, unknown>): Promise<unknown> };

export type TouchIdStatus = { available: boolean; hasKey: boolean; fingerprint: string; machine: string };

function bridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { webkit?: { messageHandlers?: { moaiAuth?: Bridge } } };
  return w.webkit?.messageHandlers?.moaiAuth ?? null;
}

export function hasTouchIdBridge() {
  return bridge() !== null;
}

/** Native errors arrive as short codes; "cancelled" means the person closed the Touch ID prompt. */
export function touchIdErrorCode(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return /cancelled|fallback|lockout|no_key|unavailable|bad_challenge|not_allowed|auth_failed|no_pending|save_failed/.exec(msg)?.[0] ?? "auth_failed";
}

export function touchIdErrorText(code: string): string | null {
  switch (code) {
    case "cancelled":
      return null;
    case "lockout":
      return "Touch ID è bloccato dopo troppi tentativi: sblocca il Mac con la password e riprova.";
    case "unavailable":
      return "Touch ID non è disponibile su questo Mac.";
    default:
      return "Touch ID non è riuscito. Riprova o accedi con email e password.";
  }
}

export async function touchIdStatus(): Promise<TouchIdStatus | null> {
  const b = bridge();
  if (!b) return null;
  try {
    return (await b.postMessage({ op: "status" })) as TouchIdStatus;
  } catch {
    return null;
  }
}

export async function touchIdSign(challenge: string) {
  return (await bridge()!.postMessage({ op: "sign", challenge })) as { fingerprint: string; signature: string };
}

export async function touchIdCreate(challenge: string) {
  return (await bridge()!.postMessage({ op: "create", challenge })) as { publicKey: string; signature: string; fingerprint: string; machine: string };
}

export async function touchIdCommit() {
  return (await bridge()!.postMessage({ op: "commit" })) as { fingerprint: string };
}

export async function touchIdDiscard() {
  await bridge()?.postMessage({ op: "discard" }).catch(() => undefined);
}

export async function touchIdForget() {
  await bridge()?.postMessage({ op: "forget" }).catch(() => undefined);
}
