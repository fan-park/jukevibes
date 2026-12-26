import type { Metadata, Viewport } from "next";
import { Jost, Tilt_Neon } from "next/font/google";
import "./globals.css";

// Next.js downloads these when it builds, so visitors' phones never ask Google for them.
const text = Jost({ subsets: ["latin", "latin-ext"], variable: "--font-text" });
const sign = Tilt_Neon({ subsets: ["latin", "latin-ext"], weight: "400", variable: "--font-sign" });

export const metadata: Metadata = {
  title: "Jukevibe: the room picks the music",
  description: "Friends in the car or at the party request songs and vote on what plays next.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "Jukevibe", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#08272f",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${text.variable} ${sign.variable}`}>
      <body>{children}</body>
    </html>
  );
}
