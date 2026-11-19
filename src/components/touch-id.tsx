"use client";

import { useEffect, useRef, useState } from "react";
import { Fingerprint, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Notice } from "@/components/ui/primitives";
import { finishDeviceKeyAction, startDeviceKeyAction } from "@/server/actions/device-keys";
import { touchIdCommit, touchIdCreate, touchIdDiscard, touchIdErrorCode, touchIdErrorText, touchIdForget, touchIdSign, touchIdStatus, type TouchIdStatus } from "@/lib/touch-id";

/** Login page: in the desktop app with a registered key, offers (and starts once) Touch ID. */
export function TouchIdLogin({ autoStart }: { autoStart: boolean }) {
  const [status, setStatus] = useState<TouchIdStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      const c = await fetch("/api/auth/device/challenge", { method: "POST" });
      const cj = (await c.json()) as { challenge?: string; error?: string };
      if (!cj.challenge) throw new Error(cj.error ?? "Accesso non riuscito.");
      let signed;
      try {
        signed = await touchIdSign(cj.challenge);
      } catch (e) {
        const text = touchIdErrorText(touchIdErrorCode(e));
        if (text) setError(text);
        return;
      }
      const r = await fetch("/api/auth/device/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ challenge: cj.challenge, ...signed }) });
      const rj = (await r.json()) as { ok?: boolean; error?: string; forget?: boolean };
      if (rj.ok) {
        window.location.href = "/";
        return;
      }
      if (rj.forget) {
        await touchIdForget();
        setStatus((s) => (s ? { ...s, hasKey: false } : s));
      }
      setError(rj.error ?? "Accesso non riuscito.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Accesso non riuscito.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    touchIdStatus().then((s) => {
      setStatus(s);
      if (s?.hasKey && autoStart && !started.current) {
        started.current = true;
        void signIn();
      }
    });
  }, []); // runs once on mount: the Touch ID prompt must not repeat on re-renders

  if (!status?.available) return null;
  if (!status.hasKey) {
    return <p className="mt-6 text-xs text-space">Dopo l&apos;accesso puoi attivare Touch ID in Impostazioni, così la prossima volta entri con il dito.</p>;
  }
  return (
    <div className="mt-6 flex flex-col gap-3">
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Button type="button" size="lg" onClick={signIn} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Fingerprint />}
        Accedi con Touch ID
      </Button>
      <div className="my-1 flex items-center gap-3 text-[11px] uppercase tracking-[0.18em] text-space">
        <span className="h-px flex-1 bg-[var(--hairline)]" />
        oppure con email e password
        <span className="h-px flex-1 bg-[var(--hairline)]" />
      </div>
    </div>
  );
}

/** Settings: turns Touch ID on for this Mac (needs the 6-digit authenticator code once). */
export function TouchIdSetup({ activeFingerprints }: { activeFingerprints: string[] }) {
  const [status, setStatus] = useState<TouchIdStatus | null | undefined>(undefined);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    touchIdStatus().then(setStatus);
  }, []);

  async function activate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const start = await startDeviceKeyAction(code);
      if (!start.challenge) {
        setError(start.error ?? "Attivazione non riuscita.");
        return;
      }
      let created;
      try {
        created = await touchIdCreate(start.challenge);
      } catch (err) {
        setError(touchIdErrorText(touchIdErrorCode(err)) ?? "Attivazione annullata.");
        return;
      }
      const fin = await finishDeviceKeyAction({ challenge: start.challenge, publicKey: created.publicKey, signature: created.signature, name: created.machine });
      if (!fin.ok) {
        await touchIdDiscard();
        setError(fin.error ?? "Attivazione non riuscita.");
        return;
      }
      await touchIdCommit();
      setDone(true);
      setCode("");
      setStatus(await touchIdStatus());
    } catch {
      setError("Attivazione non riuscita.");
    } finally {
      setBusy(false);
    }
  }

  if (status === undefined) return null;
  if (status === null) return <p className="text-sm text-graphite">Touch ID si attiva dall&apos;app MOAI OS sul Mac (non dal browser).</p>;
  if (!status.available) return <p className="text-sm text-graphite">Questo Mac non ha Touch ID disponibile.</p>;
  const activeHere = status.hasKey && activeFingerprints.includes(status.fingerprint);
  if (activeHere) {
    return <Notice tone="ok">{done ? "Fatto: da ora entri con Touch ID su questo Mac." : `Touch ID è attivo su questo Mac (${status.machine}).`}</Notice>;
  }
  return (
    <form onSubmit={activate} className="flex flex-col gap-3">
      <p className="text-sm text-graphite">Entra con il dito invece di password e codice. Per sicurezza, conferma una volta con il codice a 6 cifre dell&apos;app di autenticazione.</p>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Codice a 6 cifre">
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} required className="w-36" />
        </Field>
        <Button type="submit" disabled={busy || code.replace(/\s/g, "").length < 6}>
          {busy ? <Loader2 className="animate-spin" /> : <Fingerprint />}
          Attiva Touch ID su questo Mac
        </Button>
      </div>
    </form>
  );
}
