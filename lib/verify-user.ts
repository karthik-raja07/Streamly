import { adminAuth } from "@/lib/firebase-admin";
import clientPromise from "@/lib/mongodb";
import type { UserSessionDocument } from "@/lib/models";

export type AuthenticatedUser = {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  sessionId?: string;
  authTime?: number;
};

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
  emailVerified: boolean;
  picture?: string | null;
}

export interface SessionVerificationResult {
  valid: boolean;
  uid?: string;
  sessionId?: string;
  authTime?: number;
  error?:
    | "UNAUTHENTICATED"
    | "SESSION_REVOKED"
    | "TOKEN_EXPIRED"
    | "TOKEN_REVOKED"
    | "INVALID_TOKEN"
    | "ADMIN_CONFIG_ERROR"
    | "OTP_REQUIRED"
    | "EMAIL_VERIFICATION_REQUIRED";
}

function classifyFirebaseAdminError(err: unknown): {
  code: "ADMIN_CONFIG_ERROR" | "TOKEN_EXPIRED" | "TOKEN_REVOKED" | "INVALID_TOKEN";
  reason: string;
} {
  const errObj = err as { code?: unknown; message?: unknown };
  const fbCode = typeof errObj?.code === "string" ? errObj.code : "";
  const msg =
    err instanceof Error
      ? err.message
      : typeof errObj?.message === "string"
        ? errObj.message
        : String(err);

  if (
    fbCode === "app/invalid-credential" ||
    msg.includes("FIREBASE_SERVICE_ACCOUNT_JSON") ||
    msg.includes("Missing Firebase Admin credentials") ||
    msg.includes("missing required service account fields") ||
    msg.includes("Failed to parse private key")
  ) {
    return { code: "ADMIN_CONFIG_ERROR", reason: msg };
  }
  if (fbCode === "auth/id-token-expired") {
    return { code: "TOKEN_EXPIRED", reason: "ID token expired" };
  }
  if (fbCode === "auth/id-token-revoked") {
    return { code: "TOKEN_REVOKED", reason: "ID token revoked" };
  }
  return {
    code: "INVALID_TOKEN",
    reason: fbCode ? `${fbCode}: ${msg}` : msg,
  };
}

/**
 * Checks whether a session ID (or its corresponding Firebase auth_time) is revoked
 * or pending OTP verification, and updates lastActiveAt asynchronously for verified sessions.
 */
export async function validateAndTouchSession(
  uid: string,
  sessionId?: string | null,
  authTime?: number | null,
  options?: { allowPendingOtp?: boolean }
): Promise<{ valid: boolean; revoked: boolean; pendingOtp?: boolean }> {
  try {
    const client = await clientPromise;
    const db = client.db(process.env.MONGODB_DB || "youtube");
    const sessionsCol = db.collection<UserSessionDocument>("userSessions");

    if (sessionId) {
      const session = await sessionsCol.findOne({ sessionId, userId: uid });

      if (session && (session.isActive === false || session.revokedAt != null)) {
        return { valid: false, revoked: true };
      }

      if (
        session &&
        (session.verificationStatus === "pending_otp" ||
          session.verificationStatus === "blocked")
      ) {
        if (!options?.allowPendingOtp) {
          return { valid: false, revoked: false, pendingOtp: true };
        }
        return { valid: true, revoked: false, pendingOtp: true };
      }

      if (session && session.isActive === true) {
        const lastActiveMs = session.lastActiveAt
          ? new Date(session.lastActiveAt).getTime()
          : 0;
        if (Date.now() - lastActiveMs > 60_000) {
          sessionsCol
            .updateOne(
              { sessionId, userId: uid, isActive: true },
              { $set: { lastActiveAt: new Date() } }
            )
            .catch(() => {});
        }
        return { valid: true, revoked: false };
      }
    }

    // Secondary defense: if x-session-id was omitted or forged with a reused Firebase token
    // from a revoked sign-in (matching auth_time with zero remaining active sessions), block access.
    if (typeof authTime === "number" && authTime > 0) {
      const [revokedForAuthTime, activeForAuthTime] = await Promise.all([
        sessionsCol.countDocuments({
          userId: uid,
          authTime,
          isActive: false,
        }),
        sessionsCol.countDocuments({
          userId: uid,
          authTime,
          isActive: true,
        }),
      ]);

      if (revokedForAuthTime > 0 && activeForAuthTime === 0) {
        return { valid: false, revoked: true };
      }

      // Also block token reuse if all active sessions for this auth_time are still pending OTP
      if (!options?.allowPendingOtp && activeForAuthTime > 0 && !sessionId) {
        const verifiedCount = await sessionsCol.countDocuments({
          userId: uid,
          authTime,
          isActive: true,
          verificationStatus: { $nin: ["pending_otp", "blocked"] },
        });
        if (verifiedCount === 0) {
          return { valid: false, revoked: false, pendingOtp: true };
        }
      }
    }

    return { valid: true, revoked: false };
  } catch (err) {
    console.warn("[verifyUser] Session database lookup warning:", err);
    return { valid: true, revoked: false };
  }
}

export async function verifyUser(request: Request): Promise<string | null> {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) return null;

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    const uid = decodedToken.uid;
    if (decodedToken.email && decodedToken.email_verified === false) {
      return null;
    }
    const authTime =
      typeof decodedToken.auth_time === "number" ? decodedToken.auth_time : undefined;

    const sessionId =
      request.headers.get("x-session-id") ||
      request.headers.get("x-streamly-session-id");

    const status = await validateAndTouchSession(uid, sessionId, authTime);
    if (!status.valid) {
      console.warn(
        `[verifyUser] Session rejected for UID ${uid} (revoked=${status.revoked}, pendingOtp=${Boolean(status.pendingOtp)}, hasSessionId=${Boolean(sessionId)})`
      );
      return null;
    }

    return uid;
  } catch (err) {
    const classified = classifyFirebaseAdminError(err);
    console.warn(
      `[verifyUser] ${classified.code}:`,
      classified.reason
    );
    return null;
  }
}

/**
 * Detailed session verification helper returning explicit status codes.
 */
export async function verifyUserSession(
  request: Request
): Promise<SessionVerificationResult> {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return { valid: false, error: "UNAUTHENTICATED" };
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) {
    return { valid: false, error: "UNAUTHENTICATED" };
  }
  let uid: string;
  let authTime: number | undefined;
  let emailVerified = true;

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    uid = decodedToken.uid;
    emailVerified = decodedToken.email ? decodedToken.email_verified !== false : true;
    authTime =
      typeof decodedToken.auth_time === "number" ? decodedToken.auth_time : undefined;
  } catch (err) {
    const classified = classifyFirebaseAdminError(err);
    console.warn(
      `[verifyUserSession] ${classified.code}:`,
      classified.reason
    );
    return { valid: false, error: classified.code };
  }

  const sessionId =
    request.headers.get("x-session-id") ||
    request.headers.get("x-streamly-session-id");

  const status = await validateAndTouchSession(uid, sessionId, authTime);
  if (status.revoked) {
    return { valid: false, uid, sessionId: sessionId || undefined, authTime, error: "SESSION_REVOKED" };
  }
  if (!emailVerified) {
    return { valid: false, uid, sessionId: sessionId || undefined, authTime, error: "EMAIL_VERIFICATION_REQUIRED" };
  }
  if (status.pendingOtp) {
    return { valid: false, uid, sessionId: sessionId || undefined, authTime, error: "OTP_REQUIRED" };
  }

  return { valid: true, uid, sessionId: sessionId || undefined, authTime };
}

/**
 * Verifies the Firebase ID token and ensures the session is NOT revoked,
 * while allowing `pending_otp` sessions (used strictly by OTP verification & login-recording routes).
 */
export async function verifyFirebaseTokenAllowPendingOtp(
  request: Request
): Promise<AuthenticatedUser | null> {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) {
    return null;
  }

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    let email = decodedToken.email;
    let name = decodedToken.name;
    let picture = decodedToken.picture;
    const authTime =
      typeof decodedToken.auth_time === "number" ? decodedToken.auth_time : undefined;

    if (!email || !name) {
      const verified = await getVerifiedFirebaseUser(decodedToken.uid);
      if (verified) {
        email = email || verified.email || undefined;
        name = name || verified.name || undefined;
        picture = picture || verified.picture || undefined;
      }
    }

    const sessionId =
      request.headers.get("x-session-id") ||
      request.headers.get("x-streamly-session-id");

    const status = await validateAndTouchSession(decodedToken.uid, sessionId, authTime, {
      allowPendingOtp: true,
    });
    if (!status.valid) {
      return null;
    }

    return {
      uid: decodedToken.uid,
      email,
      name,
      picture,
      sessionId: sessionId || undefined,
      authTime,
    };
  } catch (err) {
    const classified = classifyFirebaseAdminError(err);
    console.warn(
      `[verifyFirebaseTokenAllowPendingOtp] ${classified.code}:`,
      classified.reason
    );
    return null;
  }
}

/**
 * Retrieves the verified real user record directly from Firebase Authentication on the server.
 * Never relies on client-supplied headers or frontend form inputs.
 */
export async function getVerifiedFirebaseUser(
  uid: string
): Promise<VerifiedFirebaseUser | null> {
  if (!uid || typeof uid !== "string") return null;

  try {
    const userRecord = await adminAuth.getUser(uid);
    const googleProvider = userRecord.providerData?.find(
      (p) => p.providerId === "google.com"
    );

    const email =
      userRecord.email ||
      googleProvider?.email ||
      null;

    const name =
      userRecord.displayName ||
      googleProvider?.displayName ||
      (email ? email.split("@")[0] : null);

    const picture =
      userRecord.photoURL ||
      googleProvider?.photoURL ||
      null;

    const emailVerified = Boolean(
      userRecord.emailVerified || (googleProvider && googleProvider.email)
    );

    return {
      uid: userRecord.uid,
      email,
      name,
      emailVerified,
      picture,
    };
  } catch (err) {
    console.warn(`[Firebase Admin] Failed to fetch verified user for UID ${uid}:`, (err as Error).message);
    return null;
  }
}

export async function verifyAuthUser(
  request: Request
): Promise<AuthenticatedUser | null> {
  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return null;
  }

  const token = authorization.slice("Bearer ".length).trim();
  if (!token) return null;

  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    if (decodedToken.email && decodedToken.email_verified === false) {
      return null;
    }
    let email = decodedToken.email;
    let name = decodedToken.name;
    let picture = decodedToken.picture;
    const authTime =
      typeof decodedToken.auth_time === "number" ? decodedToken.auth_time : undefined;

    // Fall back to server-side user lookup if email or name is absent on the token
    if (!email || !name) {
      const verified = await getVerifiedFirebaseUser(decodedToken.uid);
      if (verified) {
        email = email || verified.email || undefined;
        name = name || verified.name || undefined;
        picture = picture || verified.picture || undefined;
      }
    }

    const sessionId =
      request.headers.get("x-session-id") ||
      request.headers.get("x-streamly-session-id");

    const status = await validateAndTouchSession(decodedToken.uid, sessionId, authTime);
    if (!status.valid) {
      console.warn(
        `[verifyAuthUser] Session rejected for UID ${decodedToken.uid} (revoked=${status.revoked}, pendingOtp=${Boolean(status.pendingOtp)}, hasSessionId=${Boolean(sessionId)})`
      );
      return null;
    }

    return {
      uid: decodedToken.uid,
      email,
      name,
      picture,
      sessionId: sessionId || undefined,
      authTime,
    };
  } catch (err) {
    const classified = classifyFirebaseAdminError(err);
    console.warn(
      `[verifyAuthUser] ${classified.code}:`,
      classified.reason
    );
    return null;
  }
}
