"use client";

import { KeyRound, ShieldCheck, X } from "lucide-react";
import type { AiProvider, Language } from "@/contracts";

interface ByokSettingsModalProps {
  open: boolean;
  onClose: () => void;
  provider: AiProvider;
  onProviderChange: (p: AiProvider) => void;
  apiKey: string;
  onApiKeyChange: (k: string) => void;
  lang: Language;
}

export function ByokSettingsModal({
  open,
  onClose,
  provider,
  onProviderChange,
  apiKey,
  onApiKeyChange,
  lang,
}: ByokSettingsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs no-print">
      <div className="w-full max-w-md rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-amber-600" />
            <h2 className="text-base font-bold text-[#0F1E1A]">
              {lang === "ur" ? "اے آئی ماڈل اور API کی (BYOK)" : "AI Model & Bring Your Own Key"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-600">
              Provider
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onProviderChange("gemini")}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  provider === "gemini"
                    ? "border-amber-600 bg-amber-50 text-[#0F1E1A]"
                    : "border-[#E5E1D8] bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <div className="text-sm font-bold">Google Gemini</div>
                <div className="text-[11px] text-zinc-500">Default open-source</div>
              </button>
              <button
                type="button"
                onClick={() => onProviderChange("anthropic")}
                className={`rounded-xl border px-3 py-2.5 text-left transition ${
                  provider === "anthropic"
                    ? "border-amber-600 bg-amber-50 text-[#0F1E1A]"
                    : "border-[#E5E1D8] bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <div className="text-sm font-bold">Anthropic Claude</div>
                <div className="text-[11px] text-zinc-500">Live demo engine</div>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-600">
              {provider === "gemini" ? "Gemini API Key (Optional)" : "Anthropic API Key (Optional)"}
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
              placeholder={
                provider === "gemini"
                  ? "AIza... (leave empty to use server key)"
                  : "sk-ant-... (leave empty to use server key)"
              }
              className="mt-1.5 w-full rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-2.5 font-mono text-xs text-[#0F1E1A] focus:border-amber-600 focus:outline-none"
            />
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <p>
              Your key travels strictly in per-request{" "}
              <code className="font-mono font-semibold">x-ai-key</code> headers. It is never
              written to the database or server logs.
            </p>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          {apiKey && (
            <button
              type="button"
              onClick={() => onApiKeyChange("")}
              className="rounded-xl border border-[#E5E1D8] px-3 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
            >
              Clear Key
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[#0F1E1A] px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
