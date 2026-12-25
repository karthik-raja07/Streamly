import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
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

export const googleProvider = new GoogleAuthProvider();

// Request account selection and consent every time.
googleProvider.setCustomParameters({
  prompt: "consent select_account",
});

let redirectResultPromise: Promise<UserCredential | null> | null = null;

/**
 * Initiates Google Sign-In directly from a user click handler using signInWithPopup,
 * and automatically falls back to signInWithRedirect if the browser blocks popups.
 */
export async function signInWithGoogle(): Promise<{
  credential: UserCredential | null;
  redirected: boolean;
}> {
  if (typeof window !== "undefined") {
    // Start a fresh client session ID so a previously revoked localStorage sessionId
    // never causes SessionGuard to immediately sign out the newly authenticated user.
    resetSessionId();
  }

  try {
    const credential = await signInWithPopup(auth, googleProvider);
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
      console.info("[Auth] Google popup blocked; falling back to redirect.");
      await signInWithRedirect(auth, googleProvider);
      return { credential: null, redirected: true };
    }

    console.warn("[Auth] Google sign-in error:", code || "unknown");
    throw error;
  }
}

/**
 * Resolves any pending Google signInWithRedirect result once per page load.
 */
export function consumeGoogleRedirectResult(): Promise<UserCredential | null> {
  if (typeof window === "undefined") {
    return Promise.resolve(null);
  }
  if (!redirectResultPromise) {
    redirectResultPromise = getRedirectResult(auth).catch((err) => {
      console.warn("[Auth] Redirect result check failed:", err);
      return null;
    });
  }
  return redirectResultPromise;
}
