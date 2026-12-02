"use client";

import { ShieldCheck } from "lucide-react";
import type { AiProvider, Language } from "@/contracts";
import { Sheet, Tile, t } from "./ui/kit";

interface ByokSettingsModalProps {
  open: boolean;
  onClose: () => void;
  provider: AiProvider;
  onProviderChange: (p: AiProvider) => void;
  apiKey: string;
  onApiKeyChange: (k: string) => void;
  lang: Language;
}

export function ByokSettingsModal({ open, onClose, provider, onProviderChange, apiKey, onApiKeyChange, lang }: ByokSettingsModalProps) {
  return (
    <Sheet open={open} onClose={onClose} title={t(lang, "AI settings", "اے آئی سیٹنگز")}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Tile on={provider === "gemini"} onClick={() => onProviderChange("gemini")} className="py-5 text-ink">
            Gemini
          </Tile>
          <Tile on={provider === "anthropic"} onClick={() => onProviderChange("anthropic")} className="py-5 text-ink">
            Claude
          </Tile>
        </div>
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => onApiKeyChange(e.target.value)}
          placeholder={t(lang, "Your API key (optional)", "آپ کی API کی (اختیاری)")}
          className="field font-mono text-sm"
          aria-label="API key"
        />
        <p className="flex items-center gap-2 px-2 text-xs text-muted">
          <ShieldCheck className="h-4 w-4 shrink-0 text-green-deep" />
          {t(lang, "Sent only with your requests. Never saved.", "صرف درخواست کے ساتھ بھیجی جاتی ہے، محفوظ نہیں ہوتی۔")}
        </p>
        <div className="flex gap-2">
          {apiKey && (
            <button type="button" onClick={() => onApiKeyChange("")} className="btn flex-1 bg-card">
              {t(lang, "Clear", "صاف کریں")}
            </button>
          )}
          <button type="button" onClick={onClose} className="btn flex-1">
            {t(lang, "Done", "ٹھیک ہے")}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
