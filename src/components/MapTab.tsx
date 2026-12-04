"use client";

import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as LeafletMap, LayerGroup, Marker } from "leaflet";
import { LocateFixed, MapPin, Navigation, Phone, RefreshCw, Search, X } from "lucide-react";
import type { GeoPoint, Language } from "@/contracts";
import type { Store } from "@/sources/stores";
import { t } from "./ui/kit";

type Filter = "all" | "solar" | "electrical";
interface StoresResponse {
  stores: Store[];
  live: boolean;
  partial?: boolean;
  error?: string;
}

const LAHORE = { lat: 31.5204, lng: 74.3587 };
const CACHE_KEY = "solarai.stores.v1";
const CACHE_MS = 24 * 60 * 60 * 1000;

/** Per-device cache of the last results per ~1 km cell, so reopening the tab is instant. */
function cacheGet(lat: number, lng: number): StoresResponse | null {
  try {
    const all = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, { at: number; v: StoresResponse }>;
    const hit = all[`${lat.toFixed(2)},${lng.toFixed(2)}`];
    return hit && Date.now() - hit.at < CACHE_MS && !hit.v.partial ? hit.v : null;
  } catch {
    return null;
  }
}
function cachePut(lat: number, lng: number, v: StoresResponse) {
  try {
    const all = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, { at: number; v: StoresResponse }>;
    all[`${lat.toFixed(2)},${lng.toFixed(2)}`] = { at: Date.now(), v };
    const keys = Object.keys(all);
    if (keys.length > 20) delete all[keys[0]];
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch {
    /* storage blocked */
  }
}

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111;

function pinHtml(kind: Store["kind"], selected: boolean) {
  const size = selected ? 22 : 16;
  const bg = kind === "solar" ? "#23a566" : "#16181b";
  return `<span style="display:block;width:${size}px;height:${size}px;border-radius:999px;background:${bg};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)"></span>`;
}

export function MapTab({ lang, location, city, className = "" }: { lang: Language; location?: GeoPoint; city?: string; className?: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const layerRef = useRef<LayerGroup | null>(null);
  const markersRef = useRef<Map<string, Marker>>(new Map());
  const LRef = useRef<typeof import("leaflet") | null>(null);
  const fetchedAt = useRef<{ lat: number; lng: number } | null>(null);
  const centre = location ?? LAHORE;

  const [stores, setStores] = useState<Store[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [partial, setPartial] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Store | null>(null);
  const [moved, setMoved] = useState(false);
  const [ready, setReady] = useState(false);

  /** Zoom so the user and the nearest shops are all in view. */
  const fitNearest = useCallback((list: Store[], lat: number, lng: number) => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!L || !map || list.length === 0) return;
    const pts = list.slice(0, 12).map((s) => [s.lat, s.lng] as [number, number]);
    map.fitBounds(L.latLngBounds([[lat, lng], ...pts]), { padding: [40, 40], maxZoom: 15 });
  }, []);

  const load = useCallback(async (lat: number, lng: number, force = false, fit = true) => {
    fetchedAt.current = { lat, lng };
    setMoved(false);
    const cached = force ? null : cacheGet(lat, lng);
    if (cached) {
      setStores(cached.stores);
      if (fit) fitNearest(cached.stores, lat, lng);
      setPartial(false);
      setStatus("ready");
      return;
    }
    setStatus("loading");
    try {
      const res = await fetch(`/api/stores?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&radius=8000`);
      const data = (await res.json()) as StoresResponse;
      if (!res.ok || !data.live) throw new Error(data.error ?? `HTTP ${res.status}`);
      setStores(data.stores);
      if (fit) fitNearest(data.stores, lat, lng);
      setPartial(!!data.partial);
      setStatus("ready");
      cachePut(lat, lng, data);
    } catch {
      setStatus("error");
    }
  }, [fitNearest]);

  // Create the map once (Leaflet needs window → dynamic import).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !boxRef.current || mapRef.current) return;
      LRef.current = L;
      const map = L.map(boxRef.current, { zoomControl: false, attributionControl: true }).setView([centre.lat, centre.lng], 13);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        className: "map-tiles-soft",
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      map.on("moveend", () => {
        const c = map.getCenter();
        if (fetchedAt.current && km(fetchedAt.current, { lat: c.lat, lng: c.lng }) > 3) setMoved(true);
      });
      map.on("click", () => setSelected(null));
      mapRef.current = map;
      setReady(true);
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // Map is created once; later location changes recentre below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Centre + load when the map is ready or the user's location changes.
  const lat = centre.lat;
  const lng = centre.lng;
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.setView([lat, lng], mapRef.current.getZoom());
    const id = window.setTimeout(() => void load(lat, lng), 0);
    return () => window.clearTimeout(id);
  }, [ready, lat, lng, load]);

  // The quick list has no phone numbers; ask again once the full lookup has had time to finish.
  useEffect(() => {
    if (!partial || !fetchedAt.current) return;
    const { lat: a, lng: b } = fetchedAt.current;
    const id = window.setTimeout(() => void load(a, b, true, false), 45_000);
    return () => window.clearTimeout(id);
  }, [partial, load]);

  // User dot.
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map || !location) return;
    const dot = L.circleMarker([location.lat, location.lng], { radius: 7, color: "#fff", weight: 3, fillColor: "#2f80ed", fillOpacity: 1 }).addTo(map);
    return () => {
      dot.remove();
    };
  }, [ready, location]);

  // Store markers.
  const visible = useMemo(() => stores.filter((s) => filter === "all" || s.kind === filter), [stores, filter]);
  const selectedId = selected?.id;
  useEffect(() => {
    const L = LRef.current;
    const layer = layerRef.current;
    if (!ready || !L || !layer) return;
    layer.clearLayers();
    markersRef.current.clear();
    for (const s of visible) {
      const sel = s.id === selectedId;
      const m = L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: "", html: pinHtml(s.kind, sel), iconSize: sel ? [22, 22] : [16, 16], iconAnchor: sel ? [11, 11] : [8, 8] }),
        zIndexOffset: sel ? 1000 : 0,
        keyboard: true,
        title: s.name,
      });
      m.on("click", (e) => {
        e.originalEvent?.stopPropagation();
        setSelected(s);
      });
      m.addTo(layer);
      markersRef.current.set(s.id, m);
    }
  }, [ready, visible, selectedId]);

  const counts = { all: stores.length, solar: stores.filter((s) => s.kind === "solar").length, electrical: stores.filter((s) => s.kind === "electrical").length };
  const chips: [Filter, string][] = [
    ["all", t(lang, "All", "سب")],
    ["solar", t(lang, "Solar", "سولر")],
    ["electrical", t(lang, "Electrical", "الیکٹریکل")],
  ];

  return (
    <section className={`relative h-[calc(100dvh-12.5rem)] min-h-[420px] overflow-hidden rounded-[28px] bg-soft ${className}`}>
      <div ref={boxRef} className="absolute inset-0 z-0" aria-label={t(lang, "Map of shops", "دکانوں کا نقشہ")} />

      {/* Filters */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-[400] flex items-center gap-2">
        <div className="pointer-events-auto flex gap-1.5 rounded-full bg-card/95 p-1 shadow-[0_6px_20px_-10px_rgba(0,0,0,0.35)] backdrop-blur">
          {chips.map(([f, label]) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setFilter(f);
                setSelected(null);
              }}
              aria-pressed={filter === f}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${filter === f ? "bg-green text-ink" : "text-muted"}`}
            >
              {label} <span className="tabular-nums opacity-70">{counts[f]}</span>
            </button>
          ))}
        </div>
        {!location && (
          <span className="pointer-events-auto ml-auto flex items-center gap-1 rounded-full bg-card/95 px-2.5 py-1.5 text-[11px] font-medium text-muted shadow">
            <LocateFixed className="h-3 w-3" /> {t(lang, "Location off", "لوکیشن بند")}
          </span>
        )}
      </div>

      {/* Status / search this area */}
      <div className="pointer-events-none absolute inset-x-0 top-14 z-[400] flex justify-center">
        {status === "loading" ? (
          <span className="flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-green-deep" /> {t(lang, "Finding shops…", "دکانیں تلاش ہو رہی ہیں…")}
          </span>
        ) : moved ? (
          <button
            type="button"
            onClick={() => {
              const c = mapRef.current?.getCenter();
              if (c) void load(c.lat, c.lng, false, false);
            }}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-2 text-xs font-semibold text-white shadow"
          >
            <Search className="h-3.5 w-3.5" /> {t(lang, "Search this area", "اس علاقے میں تلاش کریں")}
          </button>
        ) : status === "error" ? (
          <button
            type="button"
            onClick={() => fetchedAt.current && void load(fetchedAt.current.lat, fetchedAt.current.lng, true)}
            className="pointer-events-auto rounded-full bg-card px-3 py-1.5 text-xs font-medium text-red-700 shadow"
          >
            {t(lang, "Couldn't load shops · Retry", "دکانیں لوڈ نہیں ہوئیں · دوبارہ")}
          </button>
        ) : visible.length === 0 ? (
          <span className="rounded-full bg-card px-3 py-1.5 text-xs font-medium text-muted shadow">{t(lang, "No shops found nearby", "قریب کوئی دکان نہیں ملی")}</span>
        ) : null}
      </div>

      {/* Selected shop */}
      {selected && (
        <div className="rise absolute inset-x-3 bottom-3 z-[500] rounded-[24px] bg-card p-4 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.45)]">
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${selected.kind === "solar" ? "bg-green-soft text-green-deep" : "bg-soft text-ink"}`}>
              <MapPin className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[15px] font-semibold">{selected.name}</h2>
              <p className="mt-0.5 line-clamp-2 text-xs text-muted">{selected.address ?? t(lang, "No address listed", "پتہ درج نہیں")}</p>
              <p className="mt-1 text-xs font-medium tabular-nums">
                {selected.phone ?? <span className="text-muted">{t(lang, "No number listed", "نمبر درج نہیں")}</span>}
              </p>
            </div>
            <button type="button" onClick={() => setSelected(null)} aria-label={t(lang, "Close", "بند کریں")} className="-mr-1 -mt-1 flex h-8 w-8 items-center justify-center rounded-full text-muted">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex gap-2">
            {selected.phone ? (
              <a href={`tel:${selected.phone.replace(/[^\d+]/g, "")}`} className="btn h-11 flex-1 text-sm">
                <Phone className="h-4 w-4" /> {t(lang, "Call", "کال کریں")}
              </a>
            ) : null}
            <a
              href={`https://www.google.com/maps/dir/?api=1&destination=${selected.lat},${selected.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`btn h-11 flex-1 text-sm ${selected.phone ? "bg-soft" : ""}`}
            >
              <Navigation className="h-4 w-4" /> {t(lang, "Directions", "راستہ")}
            </a>
          </div>
        </div>
      )}

      {city && !selected && status === "ready" && (
        <span className="pointer-events-none absolute bottom-3 left-3 z-[400] rounded-full bg-card/95 px-2.5 py-1 text-[11px] font-medium text-muted shadow">{city}</span>
      )}
    </section>
  );
}
