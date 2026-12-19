import type { Metadata, Viewport } from "next";
import { Alata, Instrument_Sans, Source_Code_Pro } from "next/font/google";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/ui/toast";
import "./globals.css";

const alata = Alata({
  weight: "400",
  subsets: ["latin"],
  display: "swap",
  variable: "--font-alata",
});

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-instrument-sans",
});

const sourceCodePro = Source_Code_Pro({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-source-code-pro",
});

export const metadata: Metadata = {
  title: {
    default: "Persistent Mail",
    template: "%s · Persistent Mail",
  },
  description:
    "A private, invite-only, receive-only email alias inbox for a small group of invited users.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  themeColor: "#fcf8ff",
};

/**
 * Tiny, static, flash-free theme hydration. It only reads the persisted
 * `pm-theme` preference and toggles the `dark` class. Light is the default.
 */
const THEME_SCRIPT = `try{document.documentElement.classList.toggle("dark",localStorage.getItem("pm-theme")==="dark")}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${alata.variable} ${instrumentSans.variable} ${sourceCodePro.variable}`}
    >
      <head>
        {/* Static constant script (no user or email content). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-surface font-sans text-ink antialiased">
        <a
          href="#main"
          className="sr-only rounded-[6px] bg-primary px-4 py-2 text-on-primary focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100]"
        >
          Skip to content
        </a>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
