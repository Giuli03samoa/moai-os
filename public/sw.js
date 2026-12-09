/* MOAI OS service worker (v2): only shows push notifications and opens the right page on tap. No caching. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let msg = { title: "MOAI OS", body: "Nuovo avviso", url: "/alerts", tag: "moai" };
  try {
    if (event.data) msg = { ...msg, ...event.data.json() };
  } catch {
    if (event.data) msg.body = event.data.text();
  }
  // Only same-origin paths are opened on tap.
  const url = typeof msg.url === "string" && msg.url.startsWith("/") && !msg.url.startsWith("//") ? msg.url : "/alerts";
  event.waitUntil(
    (async () => {
      let status = "shown";
      let error;
      try {
        await self.registration.showNotification(msg.title, { body: msg.body, tag: msg.tag, icon: "/icon-192.png", data: { url } });
      } catch (e) {
        status = "error";
        error = String((e && e.message) || e).slice(0, 300);
        // iOS revokes the subscription if a push shows nothing: fall back to the bare minimum.
        await self.registration.showNotification(msg.title || "MOAI OS", { body: msg.body || "" }).catch(() => {});
      }
      await report(msg.tag, status, error);
    })(),
  );
});

/** Tells MOAI OS whether the notification was shown (diagnostics; failures are ignored). */
async function report(tag, status, error) {
  try {
    const sub = await self.registration.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push/receipt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint, tag: String(tag || "").slice(0, 80), status, error }) });
  } catch {
    /* offline or Mac asleep: nothing to do */
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/alerts", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin) {
          await w.focus();
          if ("navigate" in w) await w.navigate(target);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
