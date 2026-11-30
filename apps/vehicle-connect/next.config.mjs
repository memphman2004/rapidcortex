/**
 * ADR-VC-002 Security Headers & Isolation Configuration for `connect.nexcortiq.us`.
 *
 * - Strict Content-Security-Policy (`frame-ancestors 'none'`, `base-uri 'self'`)
 * - `Referrer-Policy: no-referrer` so OAuth callback query strings (`code`, `state`) and
 *   emergency token paths never leak via `Referer` headers
 * - HSTS (`max-age=63072000; includeSubDomains; preload`)
 */

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self' https://auth.tesla.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // tsconfig `paths` resolve the shared package to TypeScript source, whose NodeNext-style
  // `./x.js` relative imports must map back to `./x.ts` under webpack.
  transpilePackages: ["rapid-cortex-shared"],
  webpack(config) {
    config.resolve = config.resolve ?? {};
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
