"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { Language } from "@/contracts";
import { SunBigArt, Wordmark } from "./ui/Art";
import { t } from "./ui/kit";

/* ── First-run storage (per-device convenience only) ─────────── */

const LANG_KEY = "suraj.lang";
const TOUR_KEY = "suraj.tourDone";

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode / blocked storage: onboarding just shows again next time */
  }
}

export const onboardingStore = {
  savedLang: (): Language | null => {
    const v = read(LANG_KEY);
    return v === "en" || v === "ur" ? v : null;
  },
  saveLang: (l: Language) => write(LANG_KEY, l),
  tourDone: () => read(TOUR_KEY) === "1",
  markTourDone: () => write(TOUR_KEY, "1"),
};

/* ── Splash: logo on every start ─────────── */

/** Shown for a moment on every app start, before the language picker (first run) or the app. */
export function Splash() {
  return (
    <div className="splash fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-bg" aria-label="Solar AI" role="img">
      <SunBigArt className="rise h-28 w-28" />
      <Wordmark className="rise-2 !text-[40px]" />
    </div>
  );
}

/* ── Language picker (first run, after the splash) ─────────── */

export function LanguagePicker({ onPick }: { onPick: (l: Language) => void }) {
  return (
    <div className="fixed inset-0 z-[60] bg-bg" role="dialog" aria-modal="true" aria-label="Choose language">
      <div className="mx-auto flex h-dvh w-full max-w-[480px] flex-col px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <SunBigArt className="h-24 w-24" />
          <Wordmark className="!text-[34px]" />
        </div>
        <h1 className="rise text-[22px] font-semibold leading-tight tracking-tight">Choose your language</h1>
        <p className="rise font-urdu text-right text-lg text-muted" dir="rtl">
          اپنی زبان منتخب کریں
        </p>
        <div className="rise-2 mt-4 grid grid-cols-2 gap-3">
          <button type="button" onClick={() => onPick("en")} className="tile h-20 flex-row gap-3 text-ink" lang="en">
            <span className="text-2xl font-semibold">Aa</span>
            <span className="text-base font-semibold">English</span>
          </button>
          <button type="button" onClick={() => onPick("ur")} className="tile h-20 flex-row gap-3 text-ink" lang="ur" dir="rtl">
            <span className="font-urdu text-2xl leading-none">اب</span>
            <span className="font-urdu text-lg font-semibold leading-normal">اردو</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Spotlight tour ─────────── */

export interface TourStep {
  /** Matches `data-tour="…"` on the element to highlight. Missing targets are skipped. */
  target: string;
  en: string;
  ur: string;
}

type Rect = { top: number; left: number; width: number; height: number };
const PAD = 8;

export function Tour({ steps, lang, onDone }: { steps: TourStep[]; lang: Language; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [vw, setVw] = useState(0);
  const [vh, setVh] = useState(0);
  const nextRef = useRef<HTMLButtonElement>(null);

  // Only steps whose element exists — looked up after mount so the screen behind has rendered.
  const [live, setLive] = useState<TourStep[] | null>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => setLive(steps.filter((s) => document.querySelector(`[data-tour="${s.target}"]`))));
    return () => cancelAnimationFrame(id);
  }, [steps]);
  const step = live?.[i];

  const measure = useCallback(() => {
    if (!step) return;
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
    setVw(window.innerWidth);
    setVh(window.innerHeight);
  }, [step]);

  useLayoutEffect(() => {
    if (!step) return;
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    el?.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
    const id = requestAnimationFrame(measure);
    const late = window.setTimeout(measure, 600); // after entry animations settle
    return () => {
      cancelAnimationFrame(id);
      window.clearTimeout(late);
    };
  }, [step, measure]);

  useEffect(() => {
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone();
      if (e.key === "ArrowRight") setI((n) => n + 1);
      if (e.key === "ArrowLeft") setI((n) => Math.max(0, n - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  const hasRect = rect !== null;
  useEffect(() => {
    if (hasRect) nextRef.current?.focus({ preventScroll: true });
  }, [i, hasRect]);

  useEffect(() => {
    if (live && !step) onDone();
  }, [live, step, onDone]);

  if (!live || !step || !rect) return null;

  const last = i === live.length - 1;
  const ur = lang === "ur";
  const below = rect.top + rect.height / 2 < vh / 2;
  const cardW = Math.min(320, vw - 32);
  const cx = rect.left + rect.width / 2;
  const cardLeft = Math.max(16, Math.min(vw - cardW - 16, cx - cardW / 2));
  const arrowLeft = Math.max(20, Math.min(cardW - 20, cx - cardLeft));

  return (
    <div className="no-print fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label={t(lang, "App tour", "ایپ کا تعارف")}>
      {/* click-catcher */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />

      {/* spotlight: the huge shadow dims everything except the hole */}
      <div
        className="tour-spot pointer-events-none absolute rounded-[22px]"
        style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
      />

      {/* tooltip card */}
      <div
        key={i}
        className="rise absolute rounded-[24px] bg-card p-4 shadow-[0_20px_50px_-20px_rgba(0,0,0,0.5)]"
        style={{
          width: cardW,
          left: cardLeft,
          ...(below ? { top: rect.top + rect.height + 14 } : { bottom: vh - rect.top + 14 }),
        }}
      >
        <span
          className="absolute h-3.5 w-3.5 rotate-45 bg-card"
          style={{ left: arrowLeft - 7, ...(below ? { top: -7 } : { bottom: -7 }) }}
          aria-hidden
        />
        <p className={`relative text-[15px] font-medium leading-snug ${ur ? "font-urdu text-right" : ""}`} dir={ur ? "rtl" : "ltr"} aria-live="polite">
          {ur ? step.ur : step.en}
        </p>
        <div className="relative mt-4 flex items-center gap-2">
          <div className="flex gap-1" aria-hidden>
            {live.map((_, n) => (
              <span key={n} className={`h-1.5 rounded-full transition-all ${n === i ? "w-4 bg-green-deep" : "w-1.5 bg-line"}`} />
            ))}
          </div>
          <div className="flex-1" />
          {!last && (
            <button type="button" onClick={onDone} className="px-2 text-xs font-semibold text-muted">
              {t(lang, "Skip", "چھوڑیں")}
            </button>
          )}
          <button ref={nextRef} type="button" onClick={() => (last ? onDone() : setI(i + 1))} className="btn h-10 px-5 text-sm">
            {last ? t(lang, "Got it", "ٹھیک ہے") : t(lang, "Next", "اگلا")}
            {!last && <ArrowRight className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}

export const WELCOME_TOUR: TourStep[] = [
  {
    target: "start",
    en: "A few quick questions. Skip any you don't know.",
    ur: "چند آسان سوال۔ جو معلوم نہ ہو، چھوڑ دیں۔",
  },
  {
    target: "gps",
    en: "Your location gives real sunlight and local prices.",
    ur: "آپ کا مقام اصل دھوپ اور مقامی ریٹ بتاتا ہے۔",
  },
  {
    target: "lang",
    en: "Switch English / Urdu anytime.",
    ur: "زبان کسی بھی وقت بدلیں۔",
  },
  {
    target: "profile",
    en: "Your profile: location, budget, AI key, past audits.",
    ur: "پروفائل: مقام، بجٹ، اے آئی کی، پرانے آڈٹ۔",
  },
  {
    target: "help",
    en: "Tap here to see this tour again.",
    ur: "یہ تعارف دوبارہ دیکھنے کے لیے یہاں دبائیں۔",
  },
];
