import type { NextConfig } from "next";

const firebaseProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();

const nextConfig: NextConfig = {
  serverExternalPackages: ["firebase-admin", "jwks-rsa"],
  async rewrites() {
    if (!firebaseProjectId) return [];
    const targetHost = `https://${firebaseProjectId}.firebaseapp.com`;
    return [
      {
        source: "/__/auth/:path*",
        destination: `${targetHost}/__/auth/:path*`,
      },
      {
        source: "/__/firebase/init.json",
        destination: `${targetHost}/__/firebase/init.json`,
      },
    ];
  },
};

export default nextConfig;
