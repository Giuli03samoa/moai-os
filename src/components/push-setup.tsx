"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BellRing, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/primitives";
import { savePushSubscriptionAction } from "@/server/actions/push";
import { hasTouchIdBridge } from "@/lib/touch-id";

type Support = "ok" | "ios-browser" | "http" | "desktop-app" | "unsupported";

function detect(): Support {
  if (hasTouchIdBridge()) return "desktop-app";
  if (window.location.protocol !== "https:") return "http";
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "ios-browser";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  return "ok";
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Settings → Notifiche: subscribes this phone (or browser) to alert notifications. */
export function PushSetup({ publicKey, subscribedEndpoints }: { publicKey: string | null; subscribedEndpoints: string[] }) {
  const router = useRouter();
  const [support, setSupport] = useState<Support | null>(null);
  const [thisDevice, setThisDevice] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const s = detect();
    setSupport(s);
    if (s !== "ok") return;
    navigator.serviceWorker
      .getRegistration("/")
      .then((reg) => {
        reg?.update().catch(() => {}); // pick up a newer sw.js
        return reg?.pushManager.getSubscription();
      })
      .then((sub) => setThisDevice(Boolean(sub && subscribedEndpoints.includes(sub.endpoint))))
      .catch(() => setThisDevice(false));
  }, [subscribedEndpoints]);

  async function enable() {
    if (!publicKey) return;
    setBusy(true);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setError(permission === "denied" ? "Le notifiche sono bloccate per MOAI OS: riattivale in Impostazioni dell'iPhone → Notifiche → MOAI OS." : "Permesso non concesso.");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      const json = sub.toJSON();
      const r = await savePushSubscriptionAction({ endpoint: json.endpoint, keys: json.keys });
      if (!r.ok) {
        setError(r.error ?? "Attivazione non riuscita.");
        return;
      }
      setDone(true);
      setThisDevice(true);
      router.refresh();
    } catch (e) {
      setError(`Attivazione non riuscita: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  if (!publicKey) return <Notice tone="warn">Notifiche non configurate sul server: mancano le chiavi VAPID nel file .env.</Notice>;
  if (support === null) return null;
  if (support === "ios-browser")
    return <Notice tone="muted">Su iPhone le notifiche funzionano solo dall&apos;app sulla schermata Home. In Safari tocca Condividi → «Aggiungi alla schermata Home», apri MOAI OS da quell&apos;icona e torna qui.</Notice>;
  if (support === "desktop-app") return <p className="text-sm text-graphite">Le notifiche si attivano dal telefono: apri MOAI OS dall&apos;icona sulla schermata Home dell&apos;iPhone e torna in questa pagina.</p>;
  if (support === "http") return <p className="text-sm text-graphite">Le notifiche si attivano aprendo MOAI OS dall&apos;indirizzo del telefono (Tailscale, https).</p>;
  if (support === "unsupported") return <p className="text-sm text-graphite">Questo browser non supporta le notifiche push.</p>;

  return (
    <div className="flex flex-col gap-3">
      {thisDevice ? (
        <Notice tone="ok">{done ? "Fatto: le notifiche sono attive su questo dispositivo. Prova con «Invia una prova» qui sotto." : "Questo dispositivo riceve già le notifiche."}</Notice>
      ) : (
        <div>
          <Button type="button" onClick={enable} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <BellRing />} Attiva notifiche su questo dispositivo
          </Button>
          <p className="mt-2 text-xs text-graphite">L&apos;iPhone chiederà il permesso: tocca «Consenti».</p>
        </div>
      )}
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </div>
  );
}
