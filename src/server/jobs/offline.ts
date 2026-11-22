import net from "net";

/**
 * MOAI OS runs on a Mac: with the lid closed the Mac wakes for a few seconds without a network
 * (Power Nap / maintenance), the worker picks up due jobs and every call fails. Those failures say
 * nothing about the integrations, so they must not use up a job's attempts.
 */

export const OFFLINE_ERROR = "Mac senza connessione a internet: il tentativo non conta, riprovo appena torna la rete.";
export const OFFLINE_RETRY_MS = 5 * 60_000;

const NETWORK_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN", "ETIMEDOUT", "ECONNRESET", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"]);
const NETWORK_TEXT = /fetch failed|socket timeout|non raggiungibile|\b(ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ENETDOWN|ETIMEDOUT|ECONNRESET)\b/i;

/** True for errors that a missing network would produce (looks at the error and its causes). */
export function looksLikeNetworkError(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 4; depth++) {
    const x = e as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof x.code === "string" && NETWORK_CODES.has(x.code)) return true;
    if (typeof x.message === "string" && NETWORK_TEXT.test(x.message)) return true;
    e = x.cause;
  }
  return false;
}

function canConnect(host: string, port: number, timeoutMs: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** Opens (and closes at once) a TCP connection to two public resolvers: no data is sent. */
async function defaultProbe() {
  const results = await Promise.all([canConnect("1.1.1.1", 443, 3000), canConnect("8.8.8.8", 443, 3000)]);
  return results.some(Boolean);
}

/** Replaceable in tests. */
export const connectivity = { online: defaultProbe };
