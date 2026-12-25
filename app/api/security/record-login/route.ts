import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  getVerifiedFirebaseUser,
  verifyFirebaseTokenAllowPendingOtp,
  verifyUserSession,
} from "@/lib/verify-user";
import {
  getClientIp,
  parseUserAgentDetails,
  resolveIpLocation,
} from "@/lib/client-info";
import {
  checkTrustedDeviceForLogin,
  issueOtpChallenge,
} from "@/lib/otp-security";
import type {
  LoginActivityDocument,
  LoginStatus,
  UserSessionDocument,
} from "@/lib/models";

export const runtime = "nodejs";
export const maxDuration = 30;

function sanitizeFailureReason(reason?: string): string {
  if (!reason || typeof reason !== "string") {
    return "Authentication attempt failed";
  }
  const cleaned = reason
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 200) || "Authentication attempt failed";
}

function sanitizeEmail(email?: string | null): string | null {
  if (!email || typeof email !== "string") return null;
  const trimmed = email.trim().toLowerCase();
  if (trimmed.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * POST /api/security/record-login
 *
 * Securely records a login attempt (success or failure), evaluates whether the
 * device/browser/IP/location is trusted, and either activates the session or
 * places it in `pending_otp` state and dispatches a 6-digit email OTP.
 */
export async function POST(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const sessionCheck = await verifyUserSession(request);
    if (sessionCheck.error === "SESSION_REVOKED") {
      return NextResponse.json(
        {
          error: "Your session has been revoked. Please sign in again.",
          code: "SESSION_REVOKED",
        },
        {
          status: 401,
          headers: { "x-session-revoked": "true" },
        }
      );
    }

    const authUser = await verifyFirebaseTokenAllowPendingOtp(request);

    const body = await request.json().catch(() => ({}));
    const {
      sessionId,
      deviceId,
      loginEventKey,
      status = "success",
      failureReason,
      attemptedEmail,
      loginMethod = "Google Authentication",
    } = body as {
      sessionId?: string;
      deviceId?: string;
      loginEventKey?: string;
      status?: LoginStatus;
      failureReason?: string;
      attemptedEmail?: string;
      loginMethod?: string;
    };

    // If status is success, valid authentication is required
    if (status === "success" && !authUser) {
      return NextResponse.json(
        { error: "Authentication required to record successful login." },
        { status: 401 }
      );
    }

    const userId = authUser?.uid || "anonymous";
    const safeAttemptedEmail =
      sanitizeEmail(authUser?.email) || sanitizeEmail(attemptedEmail);
    const ipAddress = getClientIp(request);
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, os, device } = parseUserAgentDetails(userAgent);
    const location = await resolveIpLocation(ipAddress);
    const now = new Date();

    const activeSessionId =
      (typeof sessionId === "string" && sessionId.trim().slice(0, 120)) ||
      request.headers.get("x-session-id") ||
      `sess_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    const resolvedDeviceId =
      (typeof deviceId === "string" && deviceId.trim().slice(0, 120)) ||
      request.headers.get("x-device-id") ||
      null;

    const db = await getDatabase();

    // Prevent reactivating a revoked session
    let existingSession: UserSessionDocument | null = null;
    if (status === "success" && authUser) {
      existingSession = await db
        .collection<UserSessionDocument>("userSessions")
        .findOne({ sessionId: activeSessionId, userId: authUser.uid });

      if (
        existingSession &&
        (existingSession.isActive === false || existingSession.revokedAt != null)
      ) {
        return NextResponse.json(
          {
            error: "This session has been revoked. Please sign in again.",
            code: "SESSION_REVOKED",
          },
          {
            status: 401,
            headers: { "x-session-revoked": "true" },
          }
        );
      }
    }

    const normalizedStatus: LoginStatus =
      status === "failed" ? "failed" : "success";
    const eventKey =
      (typeof loginEventKey === "string" && loginEventKey.trim().slice(0, 180)) ||
      `${userId}_${activeSessionId}_${normalizedStatus}_${Math.floor(now.getTime() / 10000)}`;

    // 1. Deduplicate and record loginActivity
    const recentWindowStart = new Date(now.getTime() - 10_000);
    const existingLog = await db
      .collection<LoginActivityDocument>("loginActivity")
      .findOne({
        $or: [
          { loginEventKey: eventKey },
          {
            userId,
            sessionId: activeSessionId,
            status: normalizedStatus,
            createdAt: { $gte: recentWindowStart },
          },
        ],
      });

    let recordId = existingLog?._id;

    if (!existingLog) {
      const logDoc: Omit<LoginActivityDocument, "_id"> = {
        userId,
        attemptedEmail: safeAttemptedEmail,
        sessionId: activeSessionId,
        loginEventKey: eventKey,
        ipAddress,
        browser,
        os,
        device,
        location,
        status: normalizedStatus,
        failureReason:
          normalizedStatus === "failed"
            ? sanitizeFailureReason(failureReason)
            : null,
        loginMethod:
          typeof loginMethod === "string" && loginMethod.trim()
            ? loginMethod.trim().slice(0, 80)
            : "Google Authentication",
        userAgent: userAgent.slice(0, 500),
        createdAt: now,
      };

      const insertResult = await db
        .collection<LoginActivityDocument>("loginActivity")
        .insertOne(logDoc as LoginActivityDocument);
      recordId = insertResult.insertedId;
    }

    // 2. If login succeeded, evaluate trusted device & OTP requirement
    let requiresOtp = false;
    let verificationStatus: "verified" | "pending_otp" | "blocked" = "verified";
    let otpReason: string | undefined;
    let otpChallenge: Record<string, unknown> | undefined;

    if (normalizedStatus === "success" && authUser) {
      let trustedDeviceId: string | null = null;

      // If this exact session is already pending/blocked OTP, keep it pending/blocked
      if (
        existingSession &&
        (existingSession.verificationStatus === "pending_otp" ||
          existingSession.verificationStatus === "blocked")
      ) {
        requiresOtp = true;
        verificationStatus = existingSession.verificationStatus;
        otpReason = "Verification pending for this session";
      } else {
        const trustCheck = await checkTrustedDeviceForLogin({
          db,
          userId: authUser.uid,
          deviceId: resolvedDeviceId,
          browser,
          os,
          device,
          ipAddress,
          location,
        });

        if (trustCheck.trusted) {
          requiresOtp = false;
          verificationStatus = "verified";
          trustedDeviceId = trustCheck.trustedDeviceId || null;
        } else {
          requiresOtp = true;
          verificationStatus = "pending_otp";
          otpReason = trustCheck.reason;
        }
      }

      await db.collection<UserSessionDocument>("userSessions").updateOne(
        { sessionId: activeSessionId },
        {
          $set: {
            sessionId: activeSessionId,
            userId: authUser.uid,
            authTime: authUser.authTime ?? null,
            deviceId: resolvedDeviceId,
            verificationStatus,
            trustedDeviceId,
            isActive: true,
            ipAddress,
            browser,
            os,
            device,
            location,
            loginMethod:
              typeof loginMethod === "string" && loginMethod.trim()
                ? loginMethod.trim().slice(0, 80)
                : "Google Authentication",
            userAgent: userAgent.slice(0, 500),
            lastActiveAt: now,
            revokedAt: null,
            revokedReason: null,
          },
          $setOnInsert: {
            createdAt: now,
          },
        },
        { upsert: true }
      );

      if (requiresOtp) {
        // Fetch verified email from Firebase Admin (never trust frontend email)
        const verifiedUser = await getVerifiedFirebaseUser(authUser.uid);
        const recipientEmail = verifiedUser?.email || authUser.email;

        if (!recipientEmail) {
          otpChallenge = {
            success: false,
            emailDeliveryFailed: true,
            error: "No verified email address found on your Firebase account.",
          };
        } else {
          const issued = await issueOtpChallenge({
            db,
            userId: authUser.uid,
            sessionId: activeSessionId,
            email: recipientEmail,
            name: verifiedUser?.name || authUser.name,
            ipAddress,
            browser,
            os,
            device,
            location,
            forceNew: false,
          });
          otpChallenge = { ...issued };
        }
      }
    }

    return NextResponse.json({
      success: true,
      sessionId: activeSessionId,
      recordId,
      requiresOtp,
      verificationStatus,
      otpReason,
      otpChallenge,
      location,
      ipAddress,
      device,
      browser,
      os,
    });
  } catch (error) {
    console.error("[Record Login API] Error:", error);
    return NextResponse.json(
      { error: "Internal server error recording login activity." },
      { status: 500 }
    );
  }
}
