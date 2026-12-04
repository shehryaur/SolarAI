import { describe, expect, it } from "vitest";
import { overpassQuery, parseOverpass, parsePhoton } from "@/sources/stores";

const overpass = {
  elements: [
    { type: "node", id: 1, lat: 31.52, lon: 74.35, tags: { shop: "electrical", name: "Ali Electric Store", phone: "+92 300 1234567", "addr:street": "Mall Road", "addr:city": "Lahore" } },
    { type: "way", id: 2, center: { lat: 31.53, lon: 74.36 }, tags: { shop: "hardware", name: "Sunrise Solar Traders", "contact:mobile": "0321-7654321", "addr:full": "Hall Road, Lahore" } },
    { type: "node", id: 3, lat: 31.54, lon: 74.37, tags: { shop: "clothes", name: "Fashion Hub" } }, // not relevant
    { type: "node", id: 4, lat: 31.55, lon: 74.38, tags: { shop: "electrical" } }, // unnamed
    { type: "node", id: 5, lat: 31.52, lon: 74.35, tags: { shop: "electrical", name: "Ali Electric Store" } }, // duplicate
    { type: "node", id: 6, lat: 31.56, lon: 74.39, tags: { craft: "electrician", name: "Bilal Wiring", website: "bilal.pk" } },
    { type: "node", id: 7, tags: { shop: "solar", name: "No Coords Solar" } },
  ],
};

describe("parseOverpass", () => {
  const stores = parseOverpass(overpass);
  it("keeps named electrical / solar shops only, deduped", () => {
    expect(stores.map((s) => s.name)).toEqual(["Ali Electric Store", "Sunrise Solar Traders", "Bilal Wiring"]);
  });
  it("reads phone, address, centre of ways, kind and safe website", () => {
    expect(stores[0]).toMatchObject({ id: "node/1", kind: "electrical", phone: "+92 300 1234567", address: "Mall Road, Lahore", lat: 31.52, lng: 74.35 });
    expect(stores[1]).toMatchObject({ id: "way/2", kind: "solar", phone: "0321-7654321", address: "Hall Road, Lahore", lat: 31.53 });
    expect(stores[2].website).toBe("https://bilal.pk/");
  });
  it("tolerates junk", () => {
    expect(parseOverpass(null)).toEqual([]);
    expect(parseOverpass({ elements: "x" })).toEqual([]);
  });
  it("builds an around-query for the point", () => {
    expect(overpassQuery(31.5204, 74.3587, 8000)).toContain("around:8000,31.52040,74.35870");
  });
});

describe("parsePhoton", () => {
  it("maps features to shops", () => {
    const s = parsePhoton({
      features: [
        { geometry: { coordinates: [74.36, 31.53] }, properties: { osm_type: "W", osm_id: 9, osm_value: "electrical", name: "Sheroz Electric", street: "Jinnah Bridge", city: "Lahore" } },
        { geometry: { coordinates: [74.37, 31.54] }, properties: { osm_type: "N", osm_id: 10, osm_value: "hardware", name: "Rewatt Solar Energy" } },
        { geometry: { coordinates: [74.38, 31.55] }, properties: { osm_type: "N", osm_id: 11, osm_value: "bakery", name: "Bread Co" } },
      ],
    });
    expect(s).toEqual([
      { id: "way/9", name: "Sheroz Electric", kind: "electrical", address: "Jinnah Bridge, Lahore", lat: 31.53, lng: 74.36 },
      { id: "node/10", name: "Rewatt Solar Energy", kind: "solar", address: undefined, lat: 31.54, lng: 74.37 },
    ]);
  });
});
