import type { Metadata } from "next";
import "@fontsource-variable/figtree";
import "@fontsource-variable/fraunces/full.css";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { ThemeProvider } from "@/hooks/use-theme";
import { AuthProvider } from "@/hooks/use-auth";
import { MotionProvider } from "@/components/motion/reduced-motion";
import { MaintenanceGate } from "@/components/maintenance-gate";
import Providers from "@/components/providers";

export const metadata: Metadata = {
  title: {
    default: "Code-Yaar — Think. Build. Evolve.",
    template: "%s | Code-Yaar",
  },
  description:
    "A platform for becoming better at actually building software. Learn concepts, build projects, prove your skills.",
  icons: {
    icon: [
      // Vector tile first: modern browsers scale it crisply on any DPI;
      // src/app/favicon.ico (auto-linked by Next) covers legacy fallbacks.
      { url: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    title: "Code-Yaar — Think. Build. Evolve.",
    description:
      "A platform for becoming better at actually building software.",
    type: "website",
  },
};

// The saved theme only reaches the DOM when Settings is saved, so without
// this pre-paint bootstrap a hard reload always flashes light mode even for
// a learner who chose dark ("system" follows the OS preference).
const themeBootstrap = `try{var p=JSON.parse(localStorage.getItem("user_preferences")||"{}");var t=p.theme;if(t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches)){document.documentElement.classList.add("dark")}}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          <AuthProvider>
            <MotionProvider>
              <Providers>
                <MaintenanceGate>{children}</MaintenanceGate>
              </Providers>
            </MotionProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
