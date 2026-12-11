import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import { isIP } from "node:net";

function parseUrl(value: string | undefined): URL | null {
  return value && URL.canParse(value) ? new URL(value) : null;
}

function validateProductionUrl(name: string, url: URL | null, pathname: string) {
  const hostname = url?.hostname.replace(/\.$/, "");
  if (
    !url || url.protocol !== "https:" || !hostname?.includes(".") ||
    isIP(hostname) || hostname.endsWith(".localhost") ||
    url.username || url.password || url.search || url.hash || url.pathname !== pathname
  ) {
    const suffix = pathname === "/" ? "" : pathname;
    throw new Error(`${name} must be a public HTTPS URL such as https://your-domain.example${suffix}.`);
  }
}

export default function nextConfig(phase: string): NextConfig {
  const api = parseUrl(process.env.NEXT_PUBLIC_API_URL);
  if (phase === PHASE_PRODUCTION_BUILD) {
    validateProductionUrl("NEXT_PUBLIC_API_URL", api, "/api");
    validateProductionUrl("NEXT_PUBLIC_SITE_URL", parseUrl(process.env.NEXT_PUBLIC_SITE_URL), "/");
  }

  return {
    // Keep Turbopack scoped to this app. Without an explicit root it can select
    // a lockfile above the repository and watch more files than necessary.
    turbopack: {
      root: __dirname,
    },
    async redirects() {
      return [
        { source: '/learn/tracks', destination: '/tracks', permanent: false },
        { source: '/learn/tracks/:slug', destination: '/tracks/:slug', permanent: false },
      ];
    },
    images: {
      remotePatterns: [
        ...(api?.protocol === "https:" ? [{
          protocol: "https" as const,
          hostname: api.hostname,
          port: api.port,
          pathname: "/media/**",
        }] : []),
        { protocol: 'https', hostname: 'code-yaar.ethiodeploy.app' },
        { protocol: 'https', hostname: '*.ethiodeploy.app' },
        ...(phase === PHASE_DEVELOPMENT_SERVER ? [
          new URL('http://localhost:8000/**'),
          new URL('http://127.0.0.1:8000/**'),
        ] : []),
      ],
      formats: ['image/avif', 'image/webp'],
      deviceSizes: [640, 750, 828, 1080, 1200],
      imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    },
  };
}
