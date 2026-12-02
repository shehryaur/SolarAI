import { afterEach, describe, expect, it, vi } from "vitest";
import { getSolarResource } from "@/sources/solar";
import { lookupMarket } from "@/sources/market";

afterEach(() => vi.unstubAllGlobals());

let k = 0;
const freshLoc = () => ({ lat: 31 + (++k) * 0.37, lng: 72 + k * 0.29 }); // avoid the in-memory cache

describe("getSolarResource never throws", () => {
  it("network error → offline table", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const r = await getSolarResource(freshLoc());
    expect(r.source).toBe("fallback_table");
    expect(r.monthlyPeakSunHours).toHaveLength(12);
    expect(r.monthlyPeakSunHours.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
  });
  it("HTTP 500 and malformed JSON → offline table", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oops", { status: 500 })));
    expect((await getSolarResource(freshLoc())).source).toBe("fallback_table");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{not json", { status: 200, headers: { "content-type": "application/json" } })));
    expect((await getSolarResource(freshLoc())).source).toBe("fallback_table");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ properties: { parameter: { ALLSKY_SFC_SW_DWN: { JAN: -999 } } } })));
    const r = await getSolarResource(freshLoc());
    expect(r.monthlyPeakSunHours.every((v) => v > 0)).toBe(true);
  });
  it("already-aborted signal → offline table, no throw", async () => {
    vi.stubGlobal("fetch", vi.fn((_u: string, init?: RequestInit) => (init?.signal?.aborted ? Promise.reject(new DOMException("aborted", "AbortError")) : Promise.resolve(Response.json({})))));
    const ac = new AbortController();
    ac.abort();
    expect((await getSolarResource(freshLoc(), { signal: ac.signal })).source).toBe("fallback_table");
  });
});

describe("lookupMarket never throws", () => {
  it("network error → snapshot, live false", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const r = await lookupMarket("jinko 585w panel");
    expect(r.live).toBe(false);
    expect(r.listings).toEqual([]);
    expect(r.snapshot).toBeDefined();
    expect(r.error).toMatch(/failed/i);
  });
  it("HTTP 403 (Cloud Run IP blocked) → snapshot", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("blocked", { status: 403 })));
    const r = await lookupMarket("lithium battery 5kwh");
    expect(r.live).toBe(false);
    expect(r.category).toBe("battery_lithium");
    expect(r.snapshot?.category).toBe("battery_lithium");
  });
  it("garbage HTML → no listings, live false", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html><body>captcha</body></html>", { status: 200 })));
    expect((await lookupMarket("hybrid inverter 6kw")).live).toBe(false);
  });
  it("empty query and aborted signal", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    expect((await lookupMarket("   ")).live).toBe(false);
    expect(f).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn((_u: string, init?: RequestInit) => (init?.signal?.aborted ? Promise.reject(new DOMException("aborted", "AbortError")) : Promise.resolve(new Response("")))));
    const ac = new AbortController();
    ac.abort();
    expect((await lookupMarket("panel", { signal: ac.signal })).live).toBe(false);
  });
  it("query only ever reaches olx.com.pk (no host injection)", async () => {
    const f = vi.fn().mockResolvedValue(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", f);
    await lookupMarket("x/../../@evil.com/#?a=b http://169.254.169.254/");
    const url = new URL(String(f.mock.calls[0][0]));
    expect(url.hostname).toBe("www.olx.com.pk");
  });
});
