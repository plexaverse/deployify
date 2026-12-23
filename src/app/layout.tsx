import type { Metadata } from "next";
import { JetBrains_Mono, Manrope, Urbanist } from "next/font/google";
import { Toaster } from 'sonner';
import { ThemeProvider } from '@/components/ThemeProvider';
import { config, validateConfig } from "@/lib/config";
import Script from 'next/script';
import "./globals.css";

// Validate required environment variables on startup (module level)
validateConfig();

const urbanist = Urbanist({ subsets: ["latin"], variable: "--font-urbanist" });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: "Deployify: git push deploys on Google Cloud",
  description: "Deployify builds every commit, gives every pull request its own link, and runs your app on Cloud Run.",
  keywords: ["deployment", "nextjs", "gcp", "cloud run", "vercel alternative"],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  try {
    new URL(config.appUrl);
  } catch (e) {
    console.error('[Layout] Failed to parse APP_URL:', config.appUrl, e);
  }

  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${urbanist.variable} ${manrope.variable} ${jetbrains.variable}`}
    >
      <body className="antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem
          disableTransitionOnChange
        >
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-full focus:bg-[var(--cta)] focus:px-5 focus:py-3 focus:font-semibold focus:text-[var(--cta-foreground)]"
          >
            Skip to content
          </a>
          {children}
          <Toaster
            position="bottom-right"
            toastOptions={{
              style: {
                background: 'var(--popover)',
                color: 'var(--popover-foreground)',
                border: '1px solid var(--border)',
                borderRadius: 20,
                fontFamily: 'inherit',
              },
            }}
          />
          <Script
            src="/deployify-insights.js"
            data-api-key="dp_37c36f31aeca110699c7cacc6c2476f2b780ca652cc19daa"
            strategy="afterInteractive"
          />
        </ThemeProvider>
      </body>
    </html>
  );
}
