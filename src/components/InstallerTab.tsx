"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw, RotateCcw } from "lucide-react";
import type { AiProvider, AuditReport, FrameMeasurement, GeoPoint, Language, MarketLookupResult } from "@/contracts";
import { recommendedPanelTiltDeg } from "@/sensors/sunAlign";
import { bestOffer, partsFromReport, partsStore, type PartState } from "./parts";
import { RoofAnnotated, RoofDiagram } from "./RoofAnnotated";
import { RoofScanner, type RoofScanResult } from "./RoofScanner";
import { WelderHelper } from "./WelderHelper";
import { pkr, t } from "./ui/kit";

export type { RoofScanResult } from "./RoofScanner";

type Seg = "angle" | "roof" | "parts";

const SOURCE: Record<string, string> = { fb_marketplace: "FB", fb_marketplace_paste: "FB", olx: "OLX", daraz: "Daraz", store: "Store", manual: "—" };

export function InstallerTab({
  lang,
  location,
  report,
  provider,
  apiKey,
  roofScan,
  onRoofScan,
  city,
}: {
  lang: Language;
  location?: GeoPoint;
  report: AuditReport | null;
  provider: AiProvider;
  apiKey: string;
  roofScan: RoofScanResult | null;
  onRoofScan: (r: RoofScanResult | null) => void;
  city?: string;
}) {
  const [seg, setSeg] = useState<Seg>("angle");
  const [frame, setFrame] = useState<FrameMeasurement | undefined>(undefined);

  const targetTilt = report?.design?.tiltDeg ?? roofScan?.recommended.tiltDeg ?? (location ? recommendedPanelTiltDeg(location.lat) : 25);
  const targetAz = report?.design?.azimuthDeg ?? roofScan?.recommended.azimuthDeg ?? 180;

  const segs: [Seg, string][] = [
    ["angle", t(lang, "Angle", "زاویہ")],
    ["roof", t(lang, "Roof", "چھت")],
    ["parts", t(lang, "Parts", "سامان")],
  ];

  return (
    <section className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-1 rounded-full bg-card p-1" role="tablist">
        {segs.map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={seg === k}
            onClick={() => setSeg(k)}
            className={`h-10 rounded-full text-sm font-semibold transition ${seg === k ? "bg-green text-ink" : "text-muted"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {seg === "angle" &&
        (location ? (
          <WelderHelper location={location} targetTiltDeg={targetTilt} targetAzimuthDeg={targetAz} frame={frame} onCaptureFrame={setFrame} lang={lang} />
        ) : (
          <p className="card text-center text-sm text-muted">{t(lang, "Turn on location first", "پہلے لوکیشن آن کریں")}</p>
        ))}

      {seg === "roof" &&
        (roofScan ? (
          <div className="flex flex-col gap-3">
            <RoofAnnotated result={roofScan} lang={lang} tiltDeg={targetTilt} azimuthDeg={targetAz} />
            <div className="grid grid-cols-[120px_1fr] items-center gap-3">
              <div className="card aspect-square p-1">
                <RoofDiagram result={roofScan} lang={lang} azimuthDeg={targetAz} />
              </div>
              <ul className="space-y-1.5 text-xs">
                {roofScan.obstacles.length === 0 && <li className="text-muted">{t(lang, "Nothing tall nearby", "آس پاس کوئی اونچی چیز نہیں")}</li>}
                {roofScan.obstacles.slice(0, 4).map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-2 rounded-xl bg-card px-3 py-1.5">
                    <span className="truncate">{o.label}</span>
                    <span className="shrink-0 tabular-nums text-muted">{o.heightM} m</span>
                  </li>
                ))}
              </ul>
            </div>
            <button type="button" onClick={() => onRoofScan(null)} className="btn-sm mx-auto bg-card">
              <RotateCcw className="h-3.5 w-3.5" /> {t(lang, "Scan again", "دوبارہ اسکین")}
            </button>
          </div>
        ) : (
          <RoofScanner lang={lang} location={location} provider={provider} apiKey={apiKey} onResult={onRoofScan} />
        ))}

      {seg === "parts" && <PartsList lang={lang} report={report} city={city} />}
    </section>
  );
}

function PartsList({ lang, report, city }: { lang: Language; report: AuditReport | null; city?: string }) {
  const parts = useMemo(() => partsFromReport(report), [report]);
  const [state, setState] = useState<Record<string, PartState>>({});
  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => setState(partsStore.load()), []);
  useEffect(() => {
    const id = requestAnimationFrame(reload);
    const onVis = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("storage", reload);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("storage", reload);
    };
  }, [reload]);

  async function checkPrices() {
    setBusy(true);
    for (const p of parts) {
      try {
        const qs = new URLSearchParams({ q: p.query, ...(p.category ? { category: p.category } : {}), ...(city ? { city } : {}) });
        const res = await fetch(`/api/market?${qs}`);
        if (!res.ok) continue;
        const offer = bestOffer((await res.json()) as MarketLookupResult);
        if (offer) partsStore.record(p.id, offer);
      } catch {
        /* skip this part */
      }
    }
    reload();
    setBusy(false);
  }

  if (!parts.length) return <p className="card text-center text-sm text-muted">{t(lang, "Run an audit first", "پہلے آڈٹ کریں")}</p>;

  const total = parts.reduce((s, p) => s + (state[p.id]?.accepted?.unitPricePkr ?? 0) * p.qty, 0);
  const missing = parts.some((p) => !state[p.id]?.accepted);

  return (
    <div className="flex flex-col gap-2">
      <ul className="space-y-1.5">
        {parts.map((p) => {
          const s = state[p.id];
          const o = s?.accepted;
          return (
            <li key={p.id} className="rounded-2xl bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate font-medium">
                  {lang === "ur" ? p.ur : p.en} <span className="text-muted">×{p.qty}</span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{o ? pkr(o.unitPricePkr * p.qty) : "—"}</span>
              </div>
              {o && (
                <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                  {o.url ? (
                    <a href={o.url} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1 truncate">
                      <span className="font-semibold text-ink">{SOURCE[o.source] ?? o.source}</span>
                      <span className="truncate">{o.title}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="truncate">
                      <span className="font-semibold text-ink">{SOURCE[o.source] ?? o.source}</span> {o.title}
                    </span>
                  )}
                  <span className="shrink-0 tabular-nums">{pkr(o.unitPricePkr)}</span>
                </div>
              )}
              {s?.improved && s.latest && (
                <button
                  type="button"
                  onClick={() => {
                    partsStore.accept(p.id);
                    reload();
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-green-soft px-2.5 py-1 text-[11px] font-semibold text-green-deep"
                >
                  {t(lang, "Better", "بہتر")} {pkr(s.latest.unitPricePkr)} · {t(lang, "Accept", "قبول کریں")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-2 rounded-2xl bg-ink px-4 py-3 text-white">
        <span className="text-sm">{t(lang, "Total", "کل")}</span>
        <span className="flex-1 text-right text-base font-semibold tabular-nums">{total > 0 ? `${missing ? "≥ " : ""}${pkr(total)}` : "—"}</span>
        <button type="button" onClick={() => void checkPrices()} disabled={busy} className="btn-round h-9 w-9 bg-white/15 text-white" aria-label={t(lang, "Check prices", "قیمتیں چیک کریں")}>
          <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
        </button>
      </div>
    </div>
  );
}
