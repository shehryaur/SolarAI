import type { Metadata } from "next";
import { Plus_Jakarta_Sans, JetBrains_Mono, Noto_Nastaliq_Urdu } from "next/font/google";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
});

const jetbrains = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const urdu = Noto_Nastaliq_Urdu({
  variable: "--font-urdu",
  subsets: ["arabic"],
  weight: ["400", "700"],
});

export const metadata: Metadata = {
  title: "Solar AI — Pakistan Solar & NEPRA 2026 Audit Agent",
  description:
    "Rooftop solar, NEPRA 2026 net-billing, phone-sensor shading & tilt, appliance swap, and quote safety agent for Pakistan.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${jakarta.variable} ${jetbrains.variable} ${urdu.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-[#FAF8F4] text-[#0F1E1A] font-sans selection:bg-amber-200 selection:text-[#0F1E1A]">
        {children}
      </body>
    </html>
  );
}
