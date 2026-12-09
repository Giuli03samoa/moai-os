import { describe, expect, it } from "vitest";
import { alertMessages, isAllowedPushEndpoint, severityAtLeast } from "@/server/notify/push";

describe("push notifications", () => {
  it("accept only real push services as endpoints (the server POSTs there)", () => {
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QGx3abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://wns2-db5p.notify.windows.com/w/?token=abc")).toBe(true);
    expect(isAllowedPushEndpoint("http://web.push.apple.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://web.push.apple.com:8443/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://web.push.apple.com.evil.test/x")).toBe(false);
    expect(isAllowedPushEndpoint("not a url")).toBe(false);
  });

  it("orders severities", () => {
    expect(severityAtLeast("CRITICAL", "WARNING")).toBe(true);
    expect(severityAtLeast("WARNING", "WARNING")).toBe(true);
    expect(severityAtLeast("INFO", "WARNING")).toBe(false);
    expect(severityAtLeast("WARNING", "CRITICAL")).toBe(false);
  });

  it("sends one message per alert, a summary above three", () => {
    const a = (i: number, severity: "WARNING" | "CRITICAL" = "WARNING") => ({ dedupeKey: `k${i}`, severity, title: `Avviso ${i}`, body: "b", href: i === 1 ? "/invoices" : null });
    const few = alertMessages([a(1, "CRITICAL"), a(2)]);
    expect(few).toEqual([
      { title: "MOAI OS · Avviso critico", body: "Avviso 1", url: "/invoices", tag: "k1", urgent: true },
      { title: "MOAI OS · Avviso", body: "Avviso 2", url: "/alerts", tag: "k2", urgent: false },
    ]);
    const many = alertMessages([a(1), a(2), a(3), a(4, "CRITICAL"), a(5)]);
    expect(many).toHaveLength(1);
    expect(many[0]).toMatchObject({ title: "MOAI OS · 5 nuovi avvisi", url: "/alerts", urgent: true });
  });
});
