/** Same-origin guard for the Touch ID and passkey endpoints: they are only meant for the app's own pages. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set(["http://localhost:3000", "http://127.0.0.1:3000"]);
  try {
    if (process.env.APP_URL) allowed.add(new URL(process.env.APP_URL).origin);
    if (process.env.PASSKEY_ORIGIN) allowed.add(new URL(process.env.PASSKEY_ORIGIN).origin);
  } catch {
    /* ignore a malformed APP_URL */
  }
  return allowed.has(origin);
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
