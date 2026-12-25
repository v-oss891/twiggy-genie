import type { Metadata, Viewport } from "next";
import { Baloo_2, Mukta } from "next/font/google";
import "./globals.css";

// Both families cover Devanagari, so Hindi and Hinglish replies look right.
const display = Baloo_2({ subsets: ["latin", "devanagari"], weight: ["600", "700"], variable: "--font-display" });
const body = Mukta({ subsets: ["latin", "devanagari"], weight: ["400", "500", "700"], variable: "--font-body" });

export const metadata: Metadata = {
  title: "Twiggy Genie",
  description: "Order food by chatting, in the browser or from any MCP-capable assistant.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffc52e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
