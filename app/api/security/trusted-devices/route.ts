import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyAuthUser, verifyUserSession } from "@/lib/verify-user";
import { getTrustedDeviceDays } from "@/lib/otp-security";
import type { OtpActivityLogDocument, TrustedDeviceDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * GET /api/security/trusted-devices
 *
 * Returns active, non-expired trusted devices and recent OTP verification activity
 * for the authenticated, verified user. Never exposes deviceTokenHash or OTP secrets.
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

    const db = await getDatabase();
    const now = new Date();

    const [rawDevices, rawOtpLogs] = await Promise.all([
      db
        .collection<TrustedDeviceDocument>("trustedDevices")
        .find(
          {
            userId: authUser.uid,
            isActive: true,
            expiresAt: { $gt: now },
          },
          {
            projection: {
              deviceTokenHash: 0, // Never expose internal token hash
            },
          }
        )
        .sort({ lastUsedAt: -1 })
        .toArray(),
      db
        .collection<OtpActivityLogDocument>("otpActivityLogs")
        .find({ userId: authUser.uid })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
    ]);

    return NextResponse.json({
      success: true,
      trustPeriodDays: getTrustedDeviceDays(),
      trustedDevices: rawDevices.map((d) => ({
        ...d,
        _id: d._id?.toString(),
      })),
      otpActivity: rawOtpLogs.map((log) => ({
        ...log,
        _id: log._id?.toString(),
      })),
    });
  } catch (error) {
    console.error("[Trusted Devices API] GET error:", error);
    return NextResponse.json(
      { error: "Failed to load trusted devices." },
      { status: 500 }
    );
  }
}
