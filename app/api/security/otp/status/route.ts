import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  getVerifiedFirebaseUser,
  verifyFirebaseTokenAllowPendingOtp,
  verifyUserSession,
} from "@/lib/verify-user";
import { maskEmailAddress } from "@/lib/otp-security";
import type { OtpChallengeDocument, UserSessionDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * GET /api/security/otp/status
 *
 * Returns current session verification state and active OTP challenge metadata
 * (never exposing OTP hashes or secrets).
 */
export async function GET(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const sessionCheck = await verifyUserSession(request);
    if (sessionCheck.error === "SESSION_REVOKED") {
      return NextResponse.json(
        { error: "Session has been revoked.", code: "SESSION_REVOKED" },
        { status: 401, headers: { "x-session-revoked": "true" } }
      );
    }

    const authUser = await verifyFirebaseTokenAllowPendingOtp(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const sessionId =
      authUser.sessionId ||
      request.headers.get("x-session-id") ||
      request.headers.get("x-streamly-session-id");

    if (!sessionId) {
      return NextResponse.json(
        { error: "Session ID header is required." },
        { status: 400 }
      );
    }

    const db = await getDatabase();
    const session = await db
      .collection<UserSessionDocument>("userSessions")
      .findOne({ sessionId, userId: authUser.uid });

    const verificationStatus = session?.verificationStatus || "verified";
    if (verificationStatus === "verified") {
      return NextResponse.json({
        verified: true,
        verificationStatus: "verified",
      });
    }

    const latestChallenge = await db
      .collection<OtpChallengeDocument>("otpChallenges")
      .findOne(
        {
          userId: authUser.uid,
          sessionId,
          status: { $in: ["pending", "expired", "exhausted", "failed_delivery"] },
        },
        { sort: { createdAt: -1 } }
      );

    const verifiedUser = await getVerifiedFirebaseUser(authUser.uid);
    const email = verifiedUser?.email || authUser.email || "";

    const now = Date.now();
    const isExpired =
      latestChallenge &&
      latestChallenge.status === "pending" &&
      new Date(latestChallenge.expiresAt).getTime() <= now;

    return NextResponse.json({
      verified: false,
      verificationStatus,
      maskedEmail: email ? maskEmailAddress(email) : null,
      challenge: latestChallenge
        ? {
            challengeId: latestChallenge.challengeId,
            status: isExpired ? "expired" : latestChallenge.status,
            expiresAt: latestChallenge.expiresAt.toISOString(),
            resendAvailableAt: latestChallenge.resendAvailableAt.toISOString(),
            attemptsRemaining: Math.max(
              0,
              latestChallenge.maxAttempts - latestChallenge.attempts
            ),
          }
        : null,
    });
  } catch (error) {
    console.error("[OTP Status API] Error:", error);
    return NextResponse.json(
      { error: "Failed to check verification status." },
      { status: 500 }
    );
  }
}
