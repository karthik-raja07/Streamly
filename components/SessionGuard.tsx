"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth, consumeGoogleRedirectResult } from "@/lib/firebase";
import {
  clearRecordedLoginFlags,
  getOrInitDeviceId,
  getOrInitSessionId,
  resetSessionId,
  trackLoginEvent,
} from "@/lib/session-client";
import OtpVerificationModal, { type OtpModalProps } from "./OtpVerificationModal";
import EmailVerificationModal from "./EmailVerificationModal";

// Module-level flag ensures window.fetch is patched synchronously on first client mount,
// BEFORE any child page useEffect hooks fire protected API requests on page refresh.
let fetchInterceptorInstalled = false;

function ensureFetchInterceptor() {
  if (typeof window === "undefined" || fetchInterceptorInstalled) return;
  fetchInterceptorInstalled = true;

  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      const isSameOriginApi =
        urlStr.startsWith("/api/") ||
        urlStr.startsWith(`${window.location.origin}/api/`);

      if (isSameOriginApi) {
        const mergedHeaders = new Headers(
          init?.headers || (input instanceof Request ? input.headers : undefined)
        );

        if (mergedHeaders.has("Authorization")) {
          if (!mergedHeaders.has("x-session-id")) {
            mergedHeaders.set("x-session-id", getOrInitSessionId());
          }
          if (!mergedHeaders.has("x-device-id")) {
            mergedHeaders.set("x-device-id", getOrInitDeviceId());
          }
        }

        const nextInit: RequestInit = {
          ...init,
          headers: mergedHeaders,
        };

        const response = await originalFetch(input, nextInit);

        if (response.status === 401) {
          const revokedHeader = response.headers.get("x-session-revoked") === "true";
          const emailVerifyHeader =
            response.headers.get("x-email-verification-required") === "true";
          const otpHeader = response.headers.get("x-otp-required") === "true";

          if (revokedHeader) {
            window.dispatchEvent(new CustomEvent("streamly:session-revoked"));
          } else if (emailVerifyHeader) {
            window.dispatchEvent(new CustomEvent("streamly:email-verification-required"));
          } else if (otpHeader) {
            window.dispatchEvent(new CustomEvent("streamly:otp-required"));
          } else {
            response
              .clone()
              .json()
              .then((body) => {
                if (body?.code === "SESSION_REVOKED") {
                  window.dispatchEvent(new CustomEvent("streamly:session-revoked"));
                } else if (body?.code === "EMAIL_VERIFICATION_REQUIRED") {
                  window.dispatchEvent(new CustomEvent("streamly:email-verification-required"));
                } else if (body?.code === "OTP_REQUIRED") {
                  window.dispatchEvent(new CustomEvent("streamly:otp-required"));
                } else if (
                  mergedHeaders.has("Authorization") &&
                  !urlStr.includes("/api/security/sessions/validate") &&
                  !urlStr.includes("/api/security/otp/") &&
                  !urlStr.includes("/api/auth/")
                ) {
                  window.dispatchEvent(new CustomEvent("streamly:check-session"));
                }
              })
              .catch(() => {
                if (
                  mergedHeaders.has("Authorization") &&
                  !urlStr.includes("/api/security/sessions/validate") &&
                  !urlStr.includes("/api/security/otp/") &&
                  !urlStr.includes("/api/auth/")
                ) {
                  window.dispatchEvent(new CustomEvent("streamly:check-session"));
                }
              });
          }
        }

        return response;
      }
    } catch {
      // Fall back cleanly to original fetch
    }

    return originalFetch(input, init);
  };
}

/**
 * Global SessionGuard (Task 4 Part 2 & Part 3):
 * 1. Synchronously installs `window.fetch` interceptor to attach `x-session-id` & `x-device-id`.
 * 2. Detects server-side session revocation (`SESSION_REVOKED`) and signs out immediately.
 * 3. Detects pending OTP verification (`OTP_REQUIRED`) and blocks access with OtpVerificationModal
 *    until the user verifies the 6-digit OTP sent to their verified Gmail.
 */
export default function SessionGuard() {
  ensureFetchInterceptor();

  const [revokedMessage, setRevokedMessage] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [emailVerificationOpen, setEmailVerificationOpen] = useState(false);
  const [otpPrompt, setOtpPrompt] = useState<{
    open: boolean;
    reason?: string | null;
    challenge?: OtpModalProps["initialChallenge"];
  }>({ open: false });

  const handlingRevocationRef = useRef(false);
  const redirectSettledRef = useRef(false);

  const handleSessionRevoked = useCallback(async () => {
    if (handlingRevocationRef.current) return;
    handlingRevocationRef.current = true;

    try {
      console.warn("[SessionGuard] Signing out due to revoked session.");
      setOtpPrompt({ open: false });
      resetSessionId();
      clearRecordedLoginFlags();
      if (auth.currentUser) {
        await signOut(auth);
      }
      setRevokedMessage(
        "Your session was signed out or revoked from another device. Please sign in again."
      );
    } catch {
      // ignore sign-out error
    } finally {
      setTimeout(() => {
        handlingRevocationRef.current = false;
      }, 2000);
    }
  }, []);

  useEffect(() => {
    const onRevokedEvent = () => {
      handleSessionRevoked();
    };

    const onOtpRequired = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | {
            otpReason?: string;
            otpChallenge?: OtpModalProps["initialChallenge"];
          }
        | undefined;

      setOtpPrompt((prev) => {
        if (prev.open && !detail?.otpChallenge && !detail?.otpReason) {
          return prev;
        }
        return {
          open: true,
          reason: detail?.otpReason || prev.reason,
          challenge: detail?.otpChallenge || prev.challenge,
        };
      });
    };

    const onEmailVerificationRequired = () => {
      setEmailVerificationOpen(true);
    };

    window.addEventListener("streamly:session-revoked", onRevokedEvent);
    window.addEventListener("streamly:email-verification-required", onEmailVerificationRequired);
    window.addEventListener("streamly:otp-required", onOtpRequired);

    let activeUser = auth.currentUser;

    const validateNow = async (forceTokenRefresh = false) => {
      const user = auth.currentUser;
      if (!user) return;
      try {
        const token = await user.getIdToken(forceTokenRefresh);
        const sessionId = getOrInitSessionId();
        const res = await fetch("/api/security/sessions/validate", {
          headers: {
            Authorization: `Bearer ${token}`,
            "x-session-id": sessionId,
          },
          cache: "no-store",
        });

        if (res.status === 401) {
          const data = await res.json().catch(() => ({}));
          console.warn("[SessionGuard] Session validation returned 401:", {
            code: data?.code || "UNKNOWN",
            revoked: Boolean(data?.revoked),
            otpRequired: Boolean(data?.otpRequired),
          });
          if (data?.revoked || data?.code === "SESSION_REVOKED") {
            await handleSessionRevoked();
          } else if (
            data?.emailVerificationRequired ||
            data?.code === "EMAIL_VERIFICATION_REQUIRED"
          ) {
            setEmailVerificationOpen(true);
          } else if (data?.otpRequired || data?.code === "OTP_REQUIRED") {
            setEmailVerificationOpen(false);
            setOtpPrompt((prev) => (prev.open ? prev : { ...prev, open: true }));
          } else if (data?.code === "TOKEN_EXPIRED" && !forceTokenRefresh) {
            await validateNow(true);
          }
        } else if (res.ok) {
          setEmailVerificationOpen(false);
          setOtpPrompt({ open: false });
        }
      } catch {
        // Ignore transient network errors
      }
    };

    // Handle returning from Google signInWithRedirect fallback exactly once.
    consumeGoogleRedirectResult()
      .then(async (outcome) => {
        redirectSettledRef.current = true;
        if (outcome.errorCode && outcome.errorMessage) {
          console.warn("[SessionGuard] Google redirect failed:", outcome.errorCode);
          if (outcome.errorCode !== "auth/redirect-cancelled-by-user") {
            setAuthNotice(outcome.errorMessage);
          }
          return;
        }

        const redirectResult = outcome.credential;
        if (!redirectResult?.user) return;

        try {
          console.info("[SessionGuard] Syncing profile and validating session for redirected user:", {
            uid: redirectResult.user.uid,
          });
          const token = await redirectResult.user.getIdToken();
          await fetch("/api/auth/sync-profile", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
              "x-session-id": getOrInitSessionId(),
              "x-device-id": getOrInitDeviceId(),
            },
            body: JSON.stringify({
              authProvider: "google.com",
              isSignup: false,
            }),
          }).catch(() => {});
          await trackLoginEvent({
            token,
            status: "success",
            loginMethod: "Google Authentication",
            forceRecord: true,
          });
          setRevokedMessage(null);
          setAuthNotice(null);
          validateNow();
        } catch {
          // Non-fatal; onAuthStateChanged will still run
        }
      })
      .catch(() => {
        redirectSettledRef.current = true;
      });

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      activeUser = user;
      if (user) {
        console.info("[SessionGuard] onAuthStateChanged received user:", {
          uid: user.uid,
        });
        setRevokedMessage(null);
        setAuthNotice(null);
        validateNow();
      } else {
        if (!redirectSettledRef.current) {
          console.info("[SessionGuard] Initial onAuthStateChanged(null) while redirect result is still settling.");
          return;
        }
        console.info("[SessionGuard] onAuthStateChanged settled signed out.");
        setOtpPrompt({ open: false });
      }
    });

    const onFocusOrVisible = () => {
      if (activeUser && document.visibilityState === "visible") {
        validateNow();
      }
    };

    const onCheckSession = () => {
      if (auth.currentUser) {
        validateNow();
      }
    };

    window.addEventListener("focus", onFocusOrVisible);
    window.addEventListener("streamly:check-session", onCheckSession);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    const interval = setInterval(() => {
      if (auth.currentUser) {
        validateNow();
      }
    }, 30000);

    return () => {
      window.removeEventListener("streamly:session-revoked", onRevokedEvent);
      window.removeEventListener("streamly:email-verification-required", onEmailVerificationRequired);
      window.removeEventListener("streamly:otp-required", onOtpRequired);
      window.removeEventListener("streamly:check-session", onCheckSession);
      unsubscribe();
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      clearInterval(interval);
    };
  }, [handleSessionRevoked]);

  const handleOtpVerified = useCallback(() => {
    setOtpPrompt({ open: false });
    window.dispatchEvent(new CustomEvent("streamly:otp-verified"));
    window.location.reload();
  }, []);

  const handleOtpSignedOut = useCallback(() => {
    setOtpPrompt({ open: false });
  }, []);

  return (
    <>
      {emailVerificationOpen && (
        <EmailVerificationModal
          onVerified={() => {
            setEmailVerificationOpen(false);
            window.dispatchEvent(new CustomEvent("streamly:check-session"));
          }}
          onSignedOut={() => {
            setEmailVerificationOpen(false);
          }}
        />
      )}

      {otpPrompt.open && !emailVerificationOpen && (
        <OtpVerificationModal
          initialReason={otpPrompt.reason}
          initialChallenge={otpPrompt.challenge}
          onVerified={handleOtpVerified}
          onSignedOut={handleOtpSignedOut}
        />
      )}

      {(revokedMessage || authNotice) && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-lg dark:border-amber-900/60 dark:bg-zinc-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-3">
            <svg
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold">
                {revokedMessage ? "Session Ended" : "Sign-In Notice"}
              </p>
              <p className="mt-1 leading-relaxed opacity-90">
                {revokedMessage || authNotice}
              </p>
            </div>
            <button
              onClick={() => {
                setRevokedMessage(null);
                setAuthNotice(null);
              }}
              className="cursor-pointer font-semibold hover:underline"
              aria-label="Dismiss notification"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}
