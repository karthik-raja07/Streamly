import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes } from "@/lib/database";
import { authorizeVideoDownload } from "@/lib/download-manager";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    // 1. Authenticate user through Firebase
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required. Please sign in to download videos." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    // 2. Parse request body
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const { videoId, clientRequestId, deviceId, deviceName, retryDownloadId } = body as {
      videoId?: unknown;
      clientRequestId?: unknown;
      deviceId?: unknown;
      deviceName?: unknown;
      retryDownloadId?: unknown;
    };

    if (typeof videoId !== "string" || !videoId.trim()) {
      return NextResponse.json(
        { error: "A valid videoId is required." },
        { status: 400 }
      );
    }

    // 3. Extract IP address, User Agent, and Client Device Token
    const forwardedFor = request.headers.get("x-forwarded-for");
    const ipAddress = forwardedFor
      ? forwardedFor.split(",")[0].trim()
      : request.headers.get("x-real-ip") || "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "";
    const headerDeviceId = request.headers.get("x-device-id");
    const resolvedDeviceId =
      typeof deviceId === "string" && deviceId.trim()
        ? deviceId.trim()
        : headerDeviceId?.trim() || undefined;

    // 4. Execute Server-Side Download Authorization
    const result = await authorizeVideoDownload({
      userId: authUser.uid,
      videoId: videoId.trim(),
      clientRequestId: typeof clientRequestId === "string" ? clientRequestId.trim() : undefined,
      ipAddress,
      userAgent,
      deviceId: resolvedDeviceId,
      deviceName: typeof deviceName === "string" ? deviceName.trim() : undefined,
      retryDownloadId: typeof retryDownloadId === "string" ? retryDownloadId.trim() : undefined,
    });

    if (!result.authorized) {
      return NextResponse.json(
        {
          error: result.error,
          quota: result.quota,
          deviceInfo: result.deviceInfo,
        },
        { status: result.statusCode }
      );
    }

    return NextResponse.json(
      {
        success: true,
        authorized: true,
        downloadId: result.downloadId,
        downloadUrl: result.downloadUrl,
        expiresAt: result.expiresAt,
        isReusedSession: result.isReusedSession,
        video: result.video,
        quota: result.quota,
        deviceInfo: result.deviceInfo,
      },
      { status: result.statusCode }
    );
  } catch (error) {
    console.error("Download authorization error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred while authorizing your download." },
      { status: 500 }
    );
  }
}
