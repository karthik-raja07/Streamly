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

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST /api/security/otp/send
 *
 * Generates and emails a fresh 6-digit OTP to the authenticated user's
 * verified Firebase email address, enforcing a 60s resend cooldown and rate limits.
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

    const ipAddress = getClientIp(request);
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, os, device } = parseUserAgentDetails(userAgent);
    const location = await resolveIpLocation(ipAddress);

    const db = await getDatabase();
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
    console.error("[OTP Send API] Error:", error);
    return NextResponse.json(
      { error: "Failed to send verification code." },
      { status: 500 }
    );
  }
}
