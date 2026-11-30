import { APP_CONFIG } from "@/shared/constants/config.js";
import localFont from "next/font/local";
import "./globals.css";
import { ThemeProvider } from "@/shared/components/ThemeProvider";
import "@/shared/services/bootstrap"; // Auto-run initializeApp (watchdog, auto-resume tunnel)
import { initConsoleLogCapture } from "@/lib/consoleLogBuffer";

// Hook console immediately at module load time (server-side only, runs once)
initConsoleLogCapture();

const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  display: "swap",
  variable: "--font-inter",
});

const materialSymbols = localFont({
  src: "./fonts/material-symbols-rounded-subset.woff2",
  variable: "--font-material-symbols",
  display: "swap",
});

export const metadata = {
  title: APP_CONFIG.name,
  description: "One endpoint for all your AI providers. Manage keys, monitor usage, and scale effortlessly.",
  icons: {
    icon: "/favicon.svg",
  },
};

export const viewport = {
  themeColor: "#806000",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en-US" className={`${inter.variable} ${materialSymbols.variable}`} suppressHydrationWarning>
      <body className="font-sans antialiased">
        <ThemeProvider>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
