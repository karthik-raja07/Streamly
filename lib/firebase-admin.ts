import "server-only";

import { cert, getApps, initializeApp, type ServiceAccount } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";

let cachedAuth: Auth | null = null;

function parseServiceAccountJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();

  // Case 1: Raw JSON object `{...}`
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed) as Record<string, unknown>;
  }

  // Case 2: JSON-stringified string `"{\"type\":...}"` (common when copied from .env.local into Vercel)
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const unwrapped = JSON.parse(trimmed) as unknown;
    if (typeof unwrapped === "string") {
      return JSON.parse(unwrapped) as Record<string, unknown>;
    }
    if (unwrapped && typeof unwrapped === "object") {
      return unwrapped as Record<string, unknown>;
    }
  }

  // Case 3: Base64-encoded JSON
  const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
  if (decoded.startsWith("{")) {
    return JSON.parse(decoded) as Record<string, unknown>;
  }

  throw new Error(
    "Unrecognized FIREBASE_SERVICE_ACCOUNT_JSON format. Provide raw JSON, JSON-stringified JSON, or base64-encoded JSON."
  );
}

function resolveFirebaseServiceAccount(): ServiceAccount {
  // 1. Single-variable JSON (raw, JSON-stringified, or base64-encoded)
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    let parsed: Record<string, unknown>;
    try {
      parsed = parseServiceAccountJson(rawJson);
    } catch {
      console.error(
        "[Firebase Admin] Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON."
      );
      throw new Error(
        "Invalid FIREBASE_SERVICE_ACCOUNT_JSON. Expected valid raw JSON, JSON-stringified JSON, or base64-encoded JSON."
      );
    }

    const projectId =
      typeof parsed.projectId === "string"
        ? parsed.projectId.trim()
        : typeof parsed.project_id === "string"
          ? parsed.project_id.trim()
          : "";
    const clientEmail =
      typeof parsed.clientEmail === "string"
        ? parsed.clientEmail.trim()
        : typeof parsed.client_email === "string"
          ? parsed.client_email.trim()
          : "";
    const rawPrivateKey =
      typeof parsed.privateKey === "string"
        ? parsed.privateKey
        : typeof parsed.private_key === "string"
          ? parsed.private_key
          : "";

    if (!projectId || !clientEmail || !rawPrivateKey) {
      console.error(
        "[Firebase Admin] FIREBASE_SERVICE_ACCOUNT_JSON is missing required fields:",
        {
          hasProjectId: Boolean(projectId),
          hasClientEmail: Boolean(clientEmail),
          hasPrivateKey: Boolean(rawPrivateKey),
        }
      );
      throw new Error(
        "FIREBASE_SERVICE_ACCOUNT_JSON is missing required service account fields (project_id, client_email, private_key)."
      );
    }

    const expectedProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
    if (expectedProjectId && projectId !== expectedProjectId) {
      console.error(
        `[Firebase Admin] Project ID mismatch: service account is "${projectId}", client NEXT_PUBLIC_FIREBASE_PROJECT_ID is "${expectedProjectId}".`
      );
    }

    return {
      ...(parsed as ServiceAccount),
      projectId,
      clientEmail,
      privateKey: rawPrivateKey.replace(/\\n/g, "\n"),
    };
  }

  // 2. Individual server-only environment variables (alternative for Vercel)
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (projectId && clientEmail && privateKey) {
    const expectedProjectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
    if (expectedProjectId && projectId !== expectedProjectId) {
      console.error(
        `[Firebase Admin] Project ID mismatch: FIREBASE_PROJECT_ID is "${projectId}", client NEXT_PUBLIC_FIREBASE_PROJECT_ID is "${expectedProjectId}".`
      );
    }
    return {
      projectId,
      clientEmail,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    };
  }

  console.error(
    "[Firebase Admin] Missing credentials. Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY."
  );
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
