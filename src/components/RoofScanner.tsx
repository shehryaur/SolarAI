"use client";

import { useEffect, useRef, useState } from "react";
import { Square, Upload, Video } from "lucide-react";
import type { AiProvider, GeoPoint, Language, Obstacle } from "@/contracts";
import type { RoofBox } from "@/agent/vision";
import { compassHeadingFromEvent, requestOrientationPermission } from "@/sensors/orientation";
import { SpinnerDots, t } from "./ui/kit";

export interface RoofFrame {
  dataUrl: string;
  headingDeg?: number;
}

export interface RoofScanResult {
  shade: "clear" | "some" | "heavy";
  obstacles: Obstacle[];
  boxes: RoofBox[];
  notes: string[];
  recommended: { azimuthDeg: number; tiltDeg: number };
  frames: RoofFrame[];
  scannedAt: string;
}

const MAX_FRAMES = 6;
const MAX_CAPTURED = 30;
const CAPTURE_EVERY_MS = 1500;
const MAX_EDGE = 1280;
const START_DIRS = [
  { k: "S", deg: 180, ur: "جنوب" },
  { k: "W", deg: 270, ur: "مغرب" },
  { k: "N", deg: 0, ur: "شمال" },
  { k: "E", deg: 90, ur: "مشرق" },
] as const;

type Phase = "idle" | "recording" | "pickStart" | "working" | "error";

/** Draw the current video frame to a JPEG data URL (long edge ≤ MAX_EDGE). */
function grab(video: HTMLVideoElement): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const s = Math.min(1, MAX_EDGE / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext("2d")?.drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.7);
}

/** Keep ≤6 frames: one per 60° sector when headings are known, else evenly spaced. */
export function pickFrames(frames: RoofFrame[], max = MAX_FRAMES): RoofFrame[] {
  if (frames.length <= max) return frames;
  const withH = frames.filter((f) => typeof f.headingDeg === "number");
  if (withH.length >= frames.length / 2) {
    const bySector = new Map<number, RoofFrame>();
    for (const f of withH) {
      const sector = Math.floor((((f.headingDeg as number) % 360) + 360) % 360 / (360 / max));
      if (!bySector.has(sector)) bySector.set(sector, f);
    }
    const picked = [...bySector.values()];
    if (picked.length >= Math.min(3, max)) return picked.slice(0, max);
  }
  return Array.from({ length: max }, (_, i) => frames[Math.floor(((i + 0.5) * frames.length) / max)]);
}

export function RoofScanner({
  lang,
  location,
  provider,
  apiKey,
  onResult,
}: {
  lang: Language;
  location?: GeoPoint;
  provider: AiProvider;
  apiKey: string;
  onResult: (r: RoofScanResult) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [heading, setHeading] = useState<number | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const framesRef = useRef<RoofFrame[]>([]);
  const headingRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const stopAll = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
  };
  useEffect(() => stopAll, []);

  // Compass while recording.
  useEffect(() => {
    if (phase !== "recording") return;
    const onOrient = (e: DeviceOrientationEvent) => {
      const h = compassHeadingFromEvent(e);
      if (h) {
        headingRef.current = h.headingDeg;
        setHeading(Math.round(h.headingDeg));
      }
    };
    window.addEventListener("deviceorientationabsolute", onOrient as EventListener);
    window.addEventListener("deviceorientation", onOrient);
    return () => {
      window.removeEventListener("deviceorientationabsolute", onOrient as EventListener);
      window.removeEventListener("deviceorientation", onOrient);
    };
  }, [phase]);

  async function send(frames: RoofFrame[]) {
    setPhase("working");
    setError(null);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json", "x-ai-provider": provider };
      if (apiKey.trim()) headers["x-ai-key"] = apiKey.trim();
      const res = await fetch("/api/roof-scan", {
        method: "POST",
        headers,
        body: JSON.stringify({
          frames: frames.map((f) => ({ mimeType: "image/jpeg", base64: f.dataUrl.split(",")[1], headingDeg: f.headingDeg })),
          lat: location?.lat,
          lng: location?.lng,
        }),
      });
      const j = (await res.json().catch(() => null)) as (Omit<RoofScanResult, "frames" | "scannedAt"> & { error?: string }) | null;
      if (!res.ok || !j || j.error) throw new Error(j?.error ?? `HTTP ${res.status}`);
      onResult({ ...j, frames, scannedAt: new Date().toISOString() });
      setPhase("idle");
    } catch (e) {
      setError((e as Error).message);
      setPhase("error");
    }
  }

  async function startRecording() {
    setError(null);
    // iOS: must be asked inside the tap.
    await requestOrientationPermission().catch(() => "denied");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
      streamRef.current = stream;
      framesRef.current = [];
      setCount(0);
      setPhase("recording");
      requestAnimationFrame(() => {
        const v = videoRef.current;
        if (!v) return;
        v.srcObject = stream;
        void v.play();
      });
      timerRef.current = window.setInterval(() => {
        const v = videoRef.current;
        if (!v || framesRef.current.length >= MAX_CAPTURED) return;
        const dataUrl = grab(v);
        if (!dataUrl) return;
        framesRef.current.push({ dataUrl, headingDeg: headingRef.current ?? undefined });
        setCount(framesRef.current.length);
      }, CAPTURE_EVERY_MS);
    } catch {
      setError(t(lang, "Camera blocked. Allow camera or upload a video.", "کیمرہ بند ہے۔ اجازت دیں یا ویڈیو اپ لوڈ کریں۔"));
      setPhase("error");
    }
  }

  function stopRecording() {
    const frames = pickFrames(framesRef.current);
    stopAll();
    if (frames.length < 2) {
      setError(t(lang, "Too short. Turn slowly for ~10 s.", "بہت مختصر۔ آہستہ گھومیں (~10 سیکنڈ)۔"));
      setPhase("error");
      return;
    }
    void send(frames);
  }

  /** Sample 6 frames from an uploaded clip, assuming one clockwise turn from `startDeg`. */
  async function sampleUpload(file: File, startDeg: number) {
    setPhase("working");
    const url = URL.createObjectURL(file);
    try {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      v.src = url;
      await new Promise<void>((ok, bad) => {
        v.onloadedmetadata = () => ok();
        v.onerror = () => bad(new Error("bad video"));
      });
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
      const frames: RoofFrame[] = [];
      for (let i = 0; i < MAX_FRAMES; i++) {
        const at = ((i + 0.5) * dur) / MAX_FRAMES;
        await new Promise<void>((ok) => {
          v.onseeked = () => ok();
          v.currentTime = at;
        });
        const dataUrl = grab(v);
        if (dataUrl) frames.push({ dataUrl, headingDeg: (startDeg + (360 * (i + 0.5)) / MAX_FRAMES) % 360 });
      }
      if (frames.length < 2) throw new Error("no frames");
      await send(frames);
    } catch {
      setError(t(lang, "Couldn't read that video.", "یہ ویڈیو نہیں پڑھی جا سکی۔"));
      setPhase("error");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (phase === "recording") {
    return (
      <div className="relative overflow-hidden rounded-[24px] bg-ink">
        <video ref={videoRef} playsInline muted className="aspect-[3/4] max-h-[52dvh] w-full object-cover" />
        <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3 text-xs font-semibold text-white">
          <span className="flex items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1">
            <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" /> {count}
          </span>
          <span className="rounded-full bg-black/40 px-2.5 py-1 tabular-nums">{heading !== null ? `${heading}°` : t(lang, "No compass", "کمپاس نہیں")}</span>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-4">
          <span className="rounded-full bg-black/40 px-3 py-1 text-xs font-medium text-white">{t(lang, "Turn slowly, full circle", "آہستہ پورا چکر گھومیں")}</span>
          <button type="button" onClick={stopRecording} className="btn h-14 w-14 rounded-full bg-white px-0" aria-label={t(lang, "Stop", "روکیں")}>
            <Square className="h-5 w-5 fill-red-500 text-red-500" />
          </button>
        </div>
      </div>
    );
  }

  if (phase === "pickStart" && videoFile) {
    return (
      <div className="card space-y-3 text-center">
        <p className="text-sm font-semibold">{t(lang, "Which way did the video start?", "ویڈیو کس سمت سے شروع ہوئی؟")}</p>
        <div className="grid grid-cols-4 gap-2">
          {START_DIRS.map((d) => (
            <button key={d.k} type="button" onClick={() => void sampleUpload(videoFile, d.deg)} className="btn-sm h-12 bg-soft">
              {lang === "ur" ? d.ur : d.k}
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (phase === "working") {
    return (
      <div className="card flex flex-col items-center gap-3 py-10 text-center">
        <SpinnerDots />
        <p className="text-sm font-medium">{t(lang, "Reading your roof…", "چھت دیکھ رہے ہیں…")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={() => void startRecording()} className="btn h-16 w-full text-base">
        <Video className="h-5 w-5" /> {t(lang, "Record roof", "چھت کی ویڈیو بنائیں")}
      </button>
      <label className="btn-sm h-12 w-full cursor-pointer justify-center bg-card">
        <Upload className="h-4 w-4" /> {t(lang, "Upload video", "ویڈیو اپ لوڈ کریں")}
        <input
          type="file"
          accept="video/*"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) {
              setVideoFile(f);
              setPhase("pickStart");
            }
          }}
        />
      </label>
      {phase === "error" && error && <p className="px-1 text-center text-xs text-red-700">{error}</p>}
    </div>
  );
}
