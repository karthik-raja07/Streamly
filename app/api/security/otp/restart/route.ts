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
import { issueOtpChallenge } from "@/lib/otp-security";
import type { UserSessionDocument } from "@/lib/models";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST /api/security/otp/restart
 *
 * Restarts verification for an expired or attempt-exhausted pending session by
 * resetting its state from `blocked` back to `pending_otp` and issuing a new OTP.
 */
export async function POST(request: Request) {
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

    const body = await request.json().catch(() => ({}));
    const sessionId =
      (typeof body.sessionId === "string" && body.sessionId.trim()) ||
      authUser.sessionId ||
      request.headers.get("x-session-id");

    if (!sessionId) {
      return NextResponse.json(
        { error: "Session ID is required." },
        { status: 400 }
      );
    }

    const verifiedUser = await getVerifiedFirebaseUser(authUser.uid);
    const recipientEmail = verifiedUser?.email || authUser.email;

    if (!recipientEmail) {
      return NextResponse.json(
        { error: "No verified email address found on your Firebase account." },
        { status: 400 }
      );
    }

    const db = await getDatabase();

    await db.collection<UserSessionDocument>("userSessions").updateOne(
      { sessionId, userId: authUser.uid, isActive: true },
      { $set: { verificationStatus: "pending_otp" } }
    );

    const ipAddress = getClientIp(request);
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, os, device } = parseUserAgentDetails(userAgent);
    const location = await resolveIpLocation(ipAddress);

    const result = await issueOtpChallenge({
      db,
      userId: authUser.uid,
      sessionId,
      email: recipientEmail,
      name: verifiedUser?.name || authUser.name,
      ipAddress,
      browser,
      os,
      device,
      location,
      forceNew: true,
    });

    if (!result.success) {
      const status = result.cooldownSeconds
        ? 429
        : result.emailDeliveryFailed
          ? 502
          : 429;
      return NextResponse.json(result, { status });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("[OTP Restart API] Error:", error);
    return NextResponse.json(
      { error: "Failed to restart OTP verification." },
      { status: 500 }
    );
  }
}
