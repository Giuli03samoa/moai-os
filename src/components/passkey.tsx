"use client";

import { useEffect, useState } from "react";
import { Loader2, ScanFace } from "lucide-react";
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { Button } from "@/components/ui/button";
import { Field, Input, Notice } from "@/components/ui/primitives";
import { finishPasskeyAction, startPasskeyAction } from "@/server/actions/passkeys";
import { hasTouchIdBridge } from "@/lib/touch-id";

/** Face ID works only over HTTPS in a normal browser (the iPhone via Tailscale); the Mac app has Touch ID. */
function usePasskeyAvailable() {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    setOk(window.location.protocol === "https:" && browserSupportsWebAuthn() && !hasTouchIdBridge());
  }, []);
  return ok;
}

/** The person closed the Face ID sheet, or there is no passkey for this site on the device. */
function isCancel(e: unknown) {
  const name = e instanceof Error ? e.name : "";
  return name === "NotAllowedError" || name === "AbortError";
}

export function PasskeyLogin() {
  const available = usePasskeyAvailable();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const o = await fetch("/api/auth/passkey/options", { method: "POST" });
      const oj = (await o.json()) as { options?: Parameters<typeof startAuthentication>[0]["optionsJSON"]; error?: string };
      if (!oj.options) throw new Error(oj.error ?? "Accesso non riuscito.");
      let assertion;
      try {
        assertion = await startAuthentication({ optionsJSON: oj.options });
      } catch (e) {
        if (!isCancel(e)) setError("Face ID non è riuscito. Riprova o accedi con email e password.");
        return;
      }
      const r = await fetch("/api/auth/passkey/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(assertion) });
      const rj = (await r.json()) as { ok?: boolean; error?: string };
      if (rj.ok) {
        window.location.href = "/";
        return;
      }
      setError(rj.error ?? "Accesso non riuscito.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Accesso non riuscito.");
    } finally {
      setBusy(false);
    }
  }

  if (!available) return null;
  return (
    <div className="mt-6 flex flex-col gap-3">
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Button type="button" size="lg" onClick={signIn} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <ScanFace />}
        Accedi con Face ID
      </Button>
      <p className="text-xs text-space">La prima volta entra con email e password, poi attiva Face ID in Impostazioni.</p>
      <div className="my-1 flex items-center gap-3 text-[11px] uppercase tracking-[0.18em] text-space">
        <span className="h-px flex-1 bg-[var(--hairline)]" />
        oppure con email e password
        <span className="h-px flex-1 bg-[var(--hairline)]" />
      </div>
    </div>
  );
}

/** Settings: turns Face ID on for this phone (needs the 6-digit authenticator code once). */
export function PasskeySetup({ onPasskeyHost }: { onPasskeyHost: boolean }) {
  const available = usePasskeyAvailable();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const start = await startPasskeyAction(code);
      if (!start.options) {
        setError(start.error ?? "Attivazione non riuscita.");
        return;
      }
      let created;
      try {
        created = await startRegistration({ optionsJSON: start.options });
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        setError(name === "InvalidStateError" ? "Face ID è già attivo su questo dispositivo." : isCancel(err) ? "Attivazione annullata." : "Attivazione non riuscita.");
        return;
      }
      const fin = await finishPasskeyAction(created);
      if (!fin.ok) {
        setError(fin.error ?? "Attivazione non riuscita.");
        return;
      }
      setDone(fin.name ?? "questo dispositivo");
      setCode("");
    } catch {
      setError("Attivazione non riuscita.");
    } finally {
      setBusy(false);
    }
  }

  if (available === null) return null;
  if (!available || !onPasskeyHost) return <p className="text-sm text-graphite">Face ID si attiva dal telefono: apri MOAI OS sull&apos;iPhone dall&apos;indirizzo Tailscale e torna in questa pagina.</p>;
  if (done) return <Notice tone="ok">Fatto: da ora su {done} entri con Face ID.</Notice>;
  return (
    <form onSubmit={activate} className="flex flex-col gap-3">
      <p className="text-sm text-graphite">Entra con Face ID invece di password e codice. Per sicurezza, conferma una volta con il codice a 6 cifre dell&apos;app di autenticazione.</p>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Codice a 6 cifre">
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} required className="w-36" />
        </Field>
        <Button type="submit" disabled={busy || code.replace(/\s/g, "").length < 6}>
          {busy ? <Loader2 className="animate-spin" /> : <ScanFace />}
          Attiva Face ID su questo dispositivo
        </Button>
      </div>
    </form>
  );
}
