/** @type {import('next').NextConfig} */
const nextConfig = {
  // Sent with every answer. The PDF viewer shows our own pages in a frame, so framing is open to this site
  // only. No rule on scripts or connections: uploads go straight to the file store, whose address differs
  // per host (docs/operations.md §4 "CSP").
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; form-action 'self'" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    },
  ],
  // The program that opens PDFs in a process of its own is not part of the bundle: carry it along.
  outputFileTracingIncludes: { "/api/**": ["./app/lib/pdf/*.mjs", "./node_modules/unpdf/**/*"] },
  distDir: process.env.E2E_DIST_DIR ?? ".next",
  experimental: {
    serverActions: { bodySizeLimit: "20mb" },
  },
};

export default nextConfig;
