
import "server-only";

import { cert, getApps, initializeApp, type ServiceAccount } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";

let cachedAuth: Auth | null = null;

function resolveFirebaseServiceAccount(): ServiceAccount {
  // 1. Single-variable JSON (or base64-encoded JSON) for Vercel / serverless hosts & local dev
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    let parsed: Record<string, unknown>;
    try {
      const decoded = rawJson.startsWith("{")
        ? rawJson
        : Buffer.from(rawJson, "base64").toString("utf8");
      parsed = JSON.parse(decoded) as Record<string, unknown>;
    } catch {
      throw new Error(
        "Invalid FIREBASE_SERVICE_ACCOUNT_JSON. Expected valid JSON or base64-encoded JSON."
      );
    }

    const privateKey =
      typeof parsed.privateKey === "string"
        ? parsed.privateKey.replace(/\\n/g, "\n")
        : typeof parsed.private_key === "string"
          ? parsed.private_key.replace(/\\n/g, "\n")
          : undefined;

    return {
      ...(parsed as ServiceAccount),
      ...(privateKey ? { privateKey } : {}),
    };
  }

  // 2. Individual server-only environment variables (alternative for Vercel)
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

  throw new Error(
    "Missing Firebase Admin credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY) in environment variables."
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
