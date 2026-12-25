import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  verifyFirebaseTokenAllowPendingOtp,
  verifyUserSession,
} from "@/lib/verify-user";
import {
  getClientIp,
  parseUserAgentDetails,
  resolveIpLocation,
} from "@/lib/client-info";
import { verifyOtpChallenge } from "@/lib/otp-security";

export const runtime = "nodejs";

/**
 * POST /api/security/otp/verify
 *
 * Verifies the 6-digit OTP for the pending session, activates the session on
 * success, and optionally registers the current device as trusted.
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
    const { otp, trustDevice = false, sessionId: bodySessionId, deviceId: bodyDeviceId } = body as {
      otp?: string;
      trustDevice?: boolean;
      sessionId?: string;
      deviceId?: string;
    };

    const sessionId =
      (typeof bodySessionId === "string" && bodySessionId.trim()) ||
      authUser.sessionId ||
      request.headers.get("x-session-id");

    if (!sessionId) {
      return NextResponse.json(
        { error: "Session ID is required." },
        { status: 400 }
      );
    }

    const deviceId =
      (typeof bodyDeviceId === "string" && bodyDeviceId.trim()) ||
      request.headers.get("x-device-id") ||
      null;

    const ipAddress = getClientIp(request);
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, os, device } = parseUserAgentDetails(userAgent);
    const location = await resolveIpLocation(ipAddress);

    const db = await getDatabase();
    const result = await verifyOtpChallenge({
      db,
      userId: authUser.uid,
      sessionId,
      otp: otp || "",
      trustDevice: Boolean(trustDevice),
      deviceId,
      ipAddress,
      browser,
      os,
      device,
      location,
    });

    if (!result.success) {
      const status =
        result.code === "EXHAUSTED" || result.code === "RATE_LIMITED" ? 429 : 400;
      return NextResponse.json(result, { status });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("[OTP Verify API] Error:", error);
    return NextResponse.json(
      { error: "Failed to verify OTP code." },
      { status: 500 }
    );
  }
}
