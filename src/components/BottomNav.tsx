"use client";

import { Home, MapPin, Store, Sun, Wrench } from "lucide-react";
import type { Language } from "@/contracts";

export type AppTab = "home" | "market" | "roof" | "installer" | "map";

interface BottomNavProps {
  tab: AppTab;
  onChange: (tab: AppTab) => void;
  lang: Language;
  hasLiveMarket?: boolean;
}

export function BottomNav({ tab, onChange, lang, hasLiveMarket }: BottomNavProps) {
  const items: Array<{
    id: AppTab;
    label: string;
    icon: typeof Home;
    dot?: boolean;
  }> = [
    { id: "home", label: lang === "ur" ? "ہوم" : "Home", icon: Home },
    { id: "market", label: lang === "ur" ? "مارکیٹ" : "Market", icon: Store, dot: hasLiveMarket },
    { id: "roof", label: lang === "ur" ? "چھت" : "Roof", icon: Sun },
    { id: "installer", label: lang === "ur" ? "مستری" : "Installer", icon: Wrench },
    { id: "map", label: lang === "ur" ? "دکانیں" : "Shops", icon: MapPin },
  ];

  return (
    <nav
      aria-label={lang === "ur" ? "مین نیویگیشن" : "Main navigation"}
      className="no-print fixed inset-x-0 bottom-0 z-30 flex justify-center pointer-events-none"
    >
      <div className="pointer-events-auto grid w-full max-w-[480px] grid-cols-5 items-center rounded-t-[28px] border-t border-line/70 bg-card px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-10px_30px_-16px_rgba(22,24,27,0.14)]">
        {items.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChange(item.id)}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              title={item.label}
              className={`relative flex h-12 flex-col items-center justify-center gap-1 rounded-2xl transition active:scale-95 ${
                active ? "text-green-deep" : "text-muted hover:text-ink"
              }`}
            >
              <span className="relative">
                <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.25 : 1.75} />
                {item.dot && !active && (
                  <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-green-deep ring-2 ring-card" />
                )}
              </span>
              <span
                className={`h-1 w-1 rounded-full transition-opacity ${
                  active ? "bg-green-deep opacity-100" : "opacity-0"
                }`}
                aria-hidden
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
