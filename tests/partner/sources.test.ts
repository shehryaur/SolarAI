import { afterEach, describe, expect, it, vi } from "vitest";
import { getSolarResource } from "@/sources/solar";
import { lookupMarket, parseDarazCatalogJson, parseFbMarketplaceHtml } from "@/sources/market";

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
  it("HTTP 403 → snapshot", async () => {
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
  it("query only ever reaches allowed Pakistani marketplace hosts (no host injection)", async () => {
    const f = vi.fn().mockResolvedValue(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", f);
    await lookupMarket("x/../../@evil.com/#?a=b http://169.254.169.254/", { city: "evil.com/Lahore" });
    const hosts = f.mock.calls.map((c) => new URL(String(c[0])).hostname);
    expect(hosts.length).toBeGreaterThanOrEqual(1);
    for (const h of hosts) {
      expect(["www.olx.com.pk", "www.facebook.com", "www.daraz.pk"]).toContain(h);
    }
  });
  it("parses Facebook Marketplace GroupCommerceProductItem JSON and filters non-PKR listings", () => {
    const html = `<script type="application/json">${JSON.stringify({
      data: {
        items: [
          {
            __typename: "GroupCommerceProductItem",
            id: "1234567890",
            marketplace_listing_title: "Longi 585W Bifacial Solar Panel",
            listing_price: { formatted_amount: "PKR23,500", amount: "23500.00" },
            location: { reverse_geocode: { city_page: { display_name: "Islamabad, Pakistan" } } },
            creation_time: 1750000000,
          },
          {
            __typename: "GroupCommerceProductItem",
            id: "9999999999",
            marketplace_listing_title: "Solar Panel US fallback",
            listing_price: { formatted_amount: "$40", amount: "40.00" },
            location: { reverse_geocode: { city_page: { display_name: "San Jose, California" } } },
          },
          {
            __typename: "GroupCommerceProductItem",
            id: "5555555555",
            marketplace_listing_title: "Jinko 585W Call for price",
            listing_price: { formatted_amount: "PKR0", amount: "0.00" },
            location: { reverse_geocode: { city_page: { display_name: "Lahore, Pakistan" } } },
          },
        ],
      },
    })}</script>`;

    const items = parseFbMarketplaceHtml(html, "panel_new_tier1");
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      source: "fb_marketplace",
      title: "Longi 585W Bifacial Solar Panel",
      pricePkr: 23500,
      url: "https://www.facebook.com/marketplace/item/1234567890",
      location: "Islamabad, Pakistan",
      specValue: 585,
      specUnit: "W",
    });
    expect(items[1].pricePkr).toBeUndefined();
  });
  it("parses Daraz.pk catalog JSON safely", () => {
    const items = parseDarazCatalogJson(
      {
        mods: {
          listItems: [
            {
              name: "SOLIS S6 PLUS 6KW HYBRID INVERTER",
              price: "240000",
              itemUrl: "//www.daraz.pk/products/solis-6kw-i123.html",
              location: "Punjab",
            },
            {
              name: "Suspicious external link",
              price: "15000",
              itemUrl: "https://evil.example/item",
              location: "Punjab",
            },
          ],
        },
      },
      "inverter_hybrid",
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      source: "daraz",
      pricePkr: 240000,
      url: "https://www.daraz.pk/products/solis-6kw-i123.html",
      location: "Punjab",
      specValue: 6,
      specUnit: "kW",
    });
    expect(items[1].url).toBeUndefined();
  });
});
