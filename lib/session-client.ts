/**
 * STREAMLY CLIENT-SIDE SESSION & LOGIN TRACKING HELPER (TASK 4 PART 2)
 *
 * Manages persistent session IDs, prevents duplicate login logging during re-renders,
 * and attaches session headers to authenticated API requests.
 */

const STORAGE_SESSION_ID_KEY = "streamly_session_id";
const STORAGE_DEVICE_ID_KEY = "streamly_device_id";
const RECORDED_SESSION_KEY_PREFIX = "streamly_login_recorded_";

// In-flight deduplication map so concurrent calls (e.g. onAuthStateChanged + signInWithPopup)
// never fire duplicate login records for the same session & status.
const inFlightLoginTracks = new Map<string, Promise<boolean>>();

/**
 * Returns the persistent browser/device identifier (preserved across sign-outs
 * so trusted devices can be recognized on future logins).
 */
export function getOrInitDeviceId(): string {
  if (typeof window === "undefined") {
    return "dev_server_render";
  }

  let deviceId = localStorage.getItem(STORAGE_DEVICE_ID_KEY);
  if (!deviceId || !deviceId.startsWith("dev_")) {
    const randomPart =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
        : Math.random().toString(36).substring(2, 14);
    deviceId = `dev_${Date.now()}_${randomPart}`;
    localStorage.setItem(STORAGE_DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

/**
 * Returns the active session ID or generates a new one.
 */
export function getOrInitSessionId(): string {
  if (typeof window === "undefined") {
    return "sess_server_render";
  }

  let sessionId = localStorage.getItem(STORAGE_SESSION_ID_KEY);
  if (!sessionId || !sessionId.startsWith("sess_")) {
    sessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    localStorage.setItem(STORAGE_SESSION_ID_KEY, sessionId);
  }
  return sessionId;
}

/**
 * Clears recorded login guard flags from sessionStorage.
 */
export function clearRecordedLoginFlags(): void {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(RECORDED_SESSION_KEY_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // ignore storage access errors
  }
}

/**
 * Clears the active session ID upon explicit sign-out or session revocation.
 */
export function resetSessionId(): string {
  if (typeof window === "undefined") return "";
  localStorage.removeItem(STORAGE_SESSION_ID_KEY);
  clearRecordedLoginFlags();
  const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  localStorage.setItem(STORAGE_SESSION_ID_KEY, newSessionId);
  return newSessionId;
}

/**
 * Best-effort server revocation of the current session during explicit user sign-out.
 */
export async function revokeCurrentSessionOnSignOut(token?: string): Promise<void> {
  if (typeof window === "undefined" || !token) return;
  const sessionId = localStorage.getItem(STORAGE_SESSION_ID_KEY);
  if (!sessionId) return;

  try {
    await fetch("/api/security/sessions/revoke", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "x-session-id": sessionId,
      },
      body: JSON.stringify({
        sessionId,
        reason: "Signed out by user",
      }),
    });
  } catch {
    // Never block sign-out if revocation request fails
  }
}

/**
 * Safely records a login event to the backend.
 * Uses both in-flight deduplication and sessionStorage guards to prevent duplicate calls
 * from React StrictMode, concurrent onAuthStateChanged callbacks, or re-renders.
 */
export async function trackLoginEvent({
  token,
  status = "success",
  failureReason,
  attemptedEmail,
  loginMethod = "Google Authentication",
  forceRecord = false,
}: {
  token?: string;
  status?: "success" | "failed";
  failureReason?: string;
  attemptedEmail?: string | null;
  loginMethod?: string;
  forceRecord?: boolean;
}): Promise<boolean> {
  if (typeof window === "undefined") return false;

  const sessionId = getOrInitSessionId();
  const deviceId = getOrInitDeviceId();
  const guardKey = `${RECORDED_SESSION_KEY_PREFIX}${sessionId}_${status}`;
  const inFlightKey = `${sessionId}_${status}`;

  // If an identical tracking request is already running right now, share its promise
  const existingPromise = inFlightLoginTracks.get(inFlightKey);
  if (existingPromise) {
    return existingPromise;
  }

  // If already recorded in this browser session and not forced, skip to prevent duplicates
  if (!forceRecord && sessionStorage.getItem(guardKey) === "true") {
    return true;
  }

  // Deterministic bucket (10-second window) prevents duplicates from overlapping triggers
  const bucket = Math.floor(Date.now() / 10000);
  const loginEventKey = `${sessionId}_${status}_${bucket}`;

  const runPromise = (async (): Promise<boolean> => {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-session-id": sessionId,
        "x-device-id": deviceId,
      };

      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }

      const res = await fetch("/api/security/record-login", {
        method: "POST",
        headers,
        body: JSON.stringify({
          sessionId,
          deviceId,
          loginEventKey,
          status,
          failureReason,
          attemptedEmail: attemptedEmail || undefined,
          loginMethod,
        }),
      });

      if (res.status === 401) {
        const data = await res.json().catch(() => ({}));
        if (data?.code === "SESSION_REVOKED") {
          resetSessionId();
          window.dispatchEvent(new CustomEvent("streamly:session-revoked"));
        }
        return false;
      }

      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (status === "success") {
          sessionStorage.setItem(guardKey, "true");
        }
        if (data?.requiresOtp) {
          window.dispatchEvent(
            new CustomEvent("streamly:otp-required", {
              detail: {
                otpReason: data.otpReason,
                otpChallenge: data.otpChallenge,
              },
            })
          );
        }
        return true;
      }
    } catch (err) {
      console.error("[SessionClient] Failed to record login:", err);
    } finally {
      inFlightLoginTracks.delete(inFlightKey);
    }

    return false;
  })();

  inFlightLoginTracks.set(inFlightKey, runPromise);
  return runPromise;
}
