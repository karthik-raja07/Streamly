
import "server-only";

import { cert, getApps, initializeApp, type ServiceAccount } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

let cachedAuth: Auth | null = null;

function resolveFirebaseServiceAccount(): ServiceAccount {
  // 1. Single-variable JSON (or base64-encoded JSON) for Vercel / serverless hosts
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    const decoded = rawJson.startsWith("{")
      ? rawJson
      : Buffer.from(rawJson, "base64").toString("utf8");
    return JSON.parse(decoded) as ServiceAccount;
  }

  // 2. Individual server-only environment variables (recommended for Vercel)
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    return {
      projectId,
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    };
  }

  // 3. Local development fallback using excluded private/ service account file
  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();
  if (serviceAccountPath) {
    const fullPath = path.resolve(process.cwd(), serviceAccountPath);
    if (existsSync(fullPath)) {
      return JSON.parse(readFileSync(fullPath, "utf8")) as ServiceAccount;
    }
  }

  throw new Error(
    "Missing Firebase Admin credentials. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT_JSON) in environment variables."
  );
}

export function getAdminAuth(): Auth {
  if (cachedAuth) return cachedAuth;

  const serviceAccount = resolveFirebaseServiceAccount();

  const adminApp =
    getApps().length > 0
      ? getApps()[0]
      : initializeApp({
          credential: cert(serviceAccount),
        });

  cachedAuth = getAuth(adminApp);
  return cachedAuth;
}

export const adminAuth: Auth = new Proxy({} as Auth, {
  get(_target, prop) {
    const authInstance = getAdminAuth();
    const value = Reflect.get(authInstance, prop, authInstance);
    return typeof value === "function" ? value.bind(authInstance) : value;
  },
});
