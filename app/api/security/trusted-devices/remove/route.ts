import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyAuthUser, verifyUserSession } from "@/lib/verify-user";
import {
  getClientIp,
  parseUserAgentDetails,
  resolveIpLocation,
} from "@/lib/client-info";
import { recordOtpActivity } from "@/lib/otp-security";
import type { TrustedDeviceDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * POST /api/security/trusted-devices/remove
 *
 * Removes a trusted device belonging to the authenticated user so it will
 * require OTP verification again on its next login.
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
    if (sessionCheck.error === "OTP_REQUIRED") {
      return NextResponse.json(
        { error: "OTP verification required.", code: "OTP_REQUIRED" },
        { status: 401, headers: { "x-otp-required": "true" } }
      );
    }

    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { trustedDeviceId } = body as { trustedDeviceId?: string };

    if (!trustedDeviceId || !ObjectId.isValid(trustedDeviceId)) {
      return NextResponse.json(
        { error: "Valid trustedDeviceId is required." },
        { status: 400 }
      );
    }

    const db = await getDatabase();
    const now = new Date();
    const deviceObjId = new ObjectId(trustedDeviceId);

    // Ownership enforced via userId: authUser.uid
    const existing = await db
      .collection<TrustedDeviceDocument>("trustedDevices")
      .findOne({ _id: deviceObjId, userId: authUser.uid, isActive: true });

    if (!existing) {
      return NextResponse.json(
        { error: "Trusted device not found or does not belong to your account." },
        { status: 404 }
      );
    }

    await db.collection<TrustedDeviceDocument>("trustedDevices").updateOne(
      { _id: deviceObjId, userId: authUser.uid },
      { $set: { isActive: false, revokedAt: now } }
    );

    const ipAddress = getClientIp(request);
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, os, device } = parseUserAgentDetails(userAgent);
    const location = await resolveIpLocation(ipAddress);

    await recordOtpActivity(db, {
      userId: authUser.uid,
      sessionId: authUser.sessionId || "unknown",
      eventType: "device_removed",
      status: "success",
      details: `Removed trusted device "${existing.deviceName}"`,
      ipAddress,
      browser,
      os,
      device,
      location,
    });

    return NextResponse.json({
      success: true,
      removedDeviceId: trustedDeviceId,
      message: `Removed "${existing.deviceName}" from trusted devices. It will require OTP verification on next login.`,
    });
  } catch (error) {
    console.error("[Remove Trusted Device API] Error:", error);
    return NextResponse.json(
      { error: "Failed to remove trusted device." },
      { status: 500 }
    );
  }
}
