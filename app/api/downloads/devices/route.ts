import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import {
  getUserActiveSubscription,
  getUserRegisteredDevices,
  removeUserDevice,
  DEVICE_LIMITS_BY_PLAN,
  parseClientDeviceInfo,
} from "@/lib/subscription";
import { logDownloadAudit } from "@/lib/download-manager";

export const runtime = "nodejs";

/**
 * GET /api/downloads/devices
 * Lists currently registered devices for the authenticated user and subscription device limits.
 */
export async function GET(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to view registered devices." },
        { status: 401 }
      );
    }

    const sub = await getUserActiveSubscription(authUser.uid);
    const devices = await getUserRegisteredDevices(authUser.uid);
    const deviceLimit = DEVICE_LIMITS_BY_PLAN[sub.plan] || 1;

    return NextResponse.json({
      success: true,
      plan: sub.plan,
      planName: sub.planName,
      deviceLimit,
      deviceCount: devices.length,
      remainingDeviceSlots: Math.max(0, deviceLimit - devices.length),
      devices: devices.map((d) => ({
        id: d._id.toString(),
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        deviceType: d.deviceType,
        browser: d.browser,
        registeredAt: d.registeredAt.toISOString(),
        lastActiveAt: d.lastActiveAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("Fetch registered devices error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve registered devices." },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/downloads/devices?deviceId=xyz
 * Deregisters a device belonging to the authenticated user.
 */
export async function DELETE(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to remove a registered device." },
        { status: 401 }
      );
    }

    const url = new URL(request.url);
    const deviceId = url.searchParams.get("deviceId");

    if (!deviceId || typeof deviceId !== "string" || !deviceId.trim()) {
      return NextResponse.json(
        { error: "A valid deviceId is required." },
        { status: 400 }
      );
    }

    const forwardedFor = request.headers.get("x-forwarded-for");
    const ipAddress = forwardedFor ? forwardedFor.split(",")[0].trim() : "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, device } = parseClientDeviceInfo(userAgent);

    const result = await removeUserDevice(authUser.uid, deviceId.trim());

    if (!result.success) {
      return NextResponse.json(
        { error: "Device not found or not registered to your account." },
        { status: 404 }
      );
    }

    await logDownloadAudit({
      userId: authUser.uid,
      action: "device_deregistered",
      outcome: "success",
      deviceId: deviceId.trim(),
      ipAddress,
      userAgent,
      browser,
      device,
      details: { deviceId: deviceId.trim() },
    });

    return NextResponse.json({
      success: true,
      message: "Device successfully deregistered from your account.",
    });
  } catch (error) {
    console.error("Deregister device error:", error);
    return NextResponse.json(
      { error: "Failed to deregister device." },
      { status: 500 }
    );
  }
}
