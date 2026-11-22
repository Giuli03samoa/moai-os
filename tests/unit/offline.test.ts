import { describe, expect, it } from "vitest";
import { looksLikeNetworkError } from "@/server/jobs/offline";

describe("network errors while the Mac is offline", () => {
  it("recognizes them by message, code or cause", () => {
    expect(looksLikeNetworkError(new TypeError("fetch failed"))).toBe(true);
    expect(looksLikeNetworkError(new Error("Legalmail: server non raggiungibile (ENOTFOUND)"))).toBe(true);
    expect(looksLikeNetworkError(Object.assign(new Error("connect failed"), { code: "ENETUNREACH" }))).toBe(true);
    expect(looksLikeNetworkError(new Error("wrapped", { cause: Object.assign(new Error("x"), { code: "EAI_AGAIN" }) }))).toBe(true);
  });
  it("leaves real integration errors alone", () => {
    expect(looksLikeNetworkError(new Error("Shopify: 401 Unauthorized"))).toBe(false);
    expect(looksLikeNetworkError(new Error("Nessun handler per il job x"))).toBe(false);
    expect(looksLikeNetworkError(null)).toBe(false);
  });
});
