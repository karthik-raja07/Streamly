import { getApp, getApps, initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  type UserCredential,
} from "firebase/auth";
import { resetSessionId } from "@/lib/session-client";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);

// Explicitly ensure local persistence across reloads & redirects on the client.
if (typeof window !== "undefined") {
  setPersistence(auth, browserLocalPersistence).catch((err) => {
    console.warn(
      "[Auth] Could not set browserLocalPersistence:",
      err instanceof Error ? err.message : String(err)
    );
  });
}

export const googleProvider = new GoogleAuthProvider();

// Request account selection and consent every time.
googleProvider.setCustomParameters({
  prompt: "consent select_account",
});

export interface GoogleRedirectOutcome {
  credential: UserCredential | null;
  errorCode: string | null;
  errorMessage: string | null;
}

let redirectResultPromise: Promise<GoogleRedirectOutcome> | null = null;

/**
 * Initiates Google Sign-In directly from a user click handler using signInWithPopup,
 * and automatically falls back to signInWithRedirect if the browser blocks popups.
 */
export async function signInWithGoogle(): Promise<{
  credential: UserCredential | null;
  redirected: boolean;
}> {
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    if (typeof window !== "undefined") {
      resetSessionId();
    }
    console.info("[Auth] Google popup sign-in succeeded:", {
      uid: credential.user.uid,
      emailVerified: credential.user.emailVerified,
    });
    return { credential, redirected: false };
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code: unknown }).code)
        : "";

    if (
      code === "auth/popup-blocked" ||
      code === "auth/operation-not-supported-in-this-environment"
    ) {
      if (typeof window !== "undefined") {
        resetSessionId();
      }
      console.info("[Auth] Google popup blocked; falling back to redirect.");
      await signInWithRedirect(auth, googleProvider);
      return { credential: null, redirected: true };
    }

    console.warn("[Auth] Google sign-in error:", code || "unknown");
    throw error;
  }
}

function formatRedirectErrorMessage(code: string | null): string | null {
  switch (code) {
    case "auth/redirect-cancelled-by-user":
      return "Google sign-in was cancelled.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized in Firebase Authentication settings.";
    case "auth/network-request-failed":
      return "Network error during Google sign-in. Please check your connection and try again.";
    case "auth/web-storage-unsupported":
    case "auth/operation-not-supported-in-this-environment":
      return "Browser storage is blocked. Please enable cookies/site storage and try again.";
    case null:
      return null;
    default:
      return "Google sign-in could not be completed. Please try again.";
  }
}

/**
 * Resolves any pending Google signInWithRedirect result exactly once per page load.
 * Never logs OAuth authorization codes, ID tokens, cookies, or secrets.
 */
export function consumeGoogleRedirectResult(): Promise<GoogleRedirectOutcome> {
  if (typeof window === "undefined") {
    return Promise.resolve({ credential: null, errorCode: null, errorMessage: null });
  }
  if (!redirectResultPromise) {
    console.info("[Auth] Redirect result processing started.");
    redirectResultPromise = getRedirectResult(auth)
      .then((credential) => {
        if (credential?.user) {
          console.info("[Auth] Redirect result user found:", {
            uid: credential.user.uid,
            emailVerified: credential.user.emailVerified,
          });
        } else {
          console.info(
            "[Auth] Redirect result returned null (no pending redirect, or cross-origin authDomain storage was blocked by the browser)."
          );
        }
        return { credential, errorCode: null, errorMessage: null };
      })
      .catch((error: unknown) => {
        const code =
          typeof error === "object" && error !== null && "code" in error
            ? String((error as { code: unknown }).code)
            : "unknown";
        console.warn("[Auth] Redirect result error:", { code });
        return {
          credential: null,
          errorCode: code,
          errorMessage: formatRedirectErrorMessage(code),
        };
      });
  }
  return redirectResultPromise;
}
