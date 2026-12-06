import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/**
 * Sent with every response. Scripts may only come from this site (Next.js's
 * own inline bootstrap scripts need 'unsafe-inline': nonces would make every
 * page dynamic and lose the static shells); no other site may frame the
 * portal, which protects the payment and grading screens from clickjacking.
 * HSTS is ignored by browsers on plain-http addresses such as localhost.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Justification documents carry their own headers (src/app/ficheiros/justificacoes/[id]/route.ts).
  headers: async () => [
    { source: "/", headers: SECURITY_HEADERS },
    { source: "/:path((?!ficheiros/).*)", headers: SECURITY_HEADERS },
  ],
  experimental: {
    // Forms are small, except a justification request with its documents: up to 8 MB of files (src/lib/uploads.ts) plus the form.
    serverActions: { bodySizeLimit: "9mb" },
  },
  cacheComponents: true,
  partialPrefetching: true,
  // PGlite ships WebAssembly + data files that must be loaded from node_modules.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
