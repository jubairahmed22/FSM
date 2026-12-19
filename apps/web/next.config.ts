import type { NextConfig } from 'next';

// The browser only talks to this origin; /api/* is proxied to the API so auth cookies are
// first-party and no CORS is involved (ADR-0003). Rewrites are resolved at build time.
const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@fsm/design-system'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${API_INTERNAL_URL}/api/:path*` }];
  },
  async headers() {
    const base = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self), microphone=()' },
    ];
    return [
      {
        // Every page except the embeddable portfolio gallery, whose framing policy is set per
        // portfolio in src/proxy.ts (VIS-029).
        source: '/((?!portfolio/[^/]+/embed$).*)',
        headers: [
          ...base,
          { key: 'X-Frame-Options', value: 'DENY' },
          // A baseline policy: no plugins, no <base> rewriting, forms post only here, never framed.
          // Script sources are not restricted yet: Next.js inlines scripts, which needs nonces.
          {
            key: 'Content-Security-Policy',
            value: "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
          },
        ],
      },
      { source: '/portfolio/:token/embed', headers: base },
    ];
  },
};

export default nextConfig;
