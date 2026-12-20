import type { NextConfig } from "next";

// La versión de esta compilación. Queda dentro del programa de las pantallas y es el BUILD_ID que
// lee el servidor: una pantalla abierta desde antes de actualizar la compara y se recarga sola
// (ver lib/cliente/version.ts). Al arrancar con `next start` se calcula otra, pero ya no se usa.
const VERSION_APP = process.env.VERSION_APP || `v${Date.now().toString(36)}`;

const nextConfig: NextConfig = {
  env: { VERSION_APP },
  generateBuildId: () => VERSION_APP,
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // pdfkit lee sus fuentes (Helvetica…) de su carpeta en tiempo de ejecución: no se empaqueta.
  serverExternalPackages: ["pdfkit"],
  partialPrefetching: true,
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
