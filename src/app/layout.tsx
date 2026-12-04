import type { Metadata } from "next";
import type { Viewport } from "next";
import { Poppins, JetBrains_Mono, Noto_Nastaliq_Urdu } from "next/font/google";
import "./globals.css";

const poppins = Poppins({
  variable: "--font-poppins",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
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
  title: "Solar AI — Solar Audit",
  description: "Find the right rooftop solar for your home in Pakistan.",
};

export const viewport: Viewport = {
  themeColor: "#eceef1",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: browsers / extensions add attributes to <html> before React loads
    // (e.g. Chrome's __gcrremoteframetoken). Only affects this element's own attributes.
    <html
      suppressHydrationWarning
      lang="en"
      className={`${poppins.variable} ${jetbrains.variable} ${urdu.variable} h-full antialiased`}
    >
      <body className="min-h-full bg-bg font-sans text-ink selection:bg-green/40">
        {children}
      </body>
    </html>
  );
}
