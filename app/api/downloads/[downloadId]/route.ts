import { NextResponse } from "next/server";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import { updateDownloadStatus } from "@/lib/download-manager";
import type { DownloadRecordDocument, DownloadStatus } from "@/lib/models";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ downloadId: string }>;
};

/**
 * GET: Retrieve download session metadata or initiate secure file redirect
 */
export async function GET(request: Request, { params }: RouteContext) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to access download." },
        { status: 401 }
      );
    }

    const { downloadId } = await params;
    if (!downloadId) {
      return NextResponse.json(
        { error: "Download ID is required." },
        { status: 400 }
      );
    }

    const db = await getDatabase();
    const download = await db
      .collection<DownloadRecordDocument>("downloadRecords")
      .findOne({ downloadId });

    if (!download) {
      return NextResponse.json(
        { error: "Download record not found." },
        { status: 404 }
      );
    }

    if (download.userId !== authUser.uid) {
      return NextResponse.json(
        { error: "Access denied. You do not own this download record." },
        { status: 403 }
      );
    }

    const now = new Date();
    const isExpired =
      download.downloadUrlExpiresAt &&
      new Date(download.downloadUrlExpiresAt).getTime() <= now.getTime();

    if (isExpired) {
      return NextResponse.json(
        {
          error: "Download authorization URL has expired. Please request a new download.",
          status: "expired",
        },
        { status: 410 }
      );
    }

    const url = new URL(request.url);
    const redirectMode = url.searchParams.get("redirect") === "true";

    // If client requested direct file redirection
    if (redirectMode && download.downloadUrl) {
      return NextResponse.redirect(download.downloadUrl, 302);
    }

    return NextResponse.json({
      downloadId: download.downloadId,
      videoId: download.videoId,
      videoTitle: download.videoTitle,
      status: download.status,
      plan: download.plan,
      fileSize: download.fileSize,
      downloadUrl: download.downloadUrl,
      expiresAt: download.downloadUrlExpiresAt?.toISOString(),
      createdAt: download.createdAt.toISOString(),
      completedAt: download.completedAt?.toISOString() || null,
    });
  } catch (error) {
    console.error("Fetch download error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve download details." },
      { status: 500 }
    );
  }
}

/**
 * PATCH: Update download status (authorized -> in_progress -> completed / failed / interrupted)
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to update download." },
        { status: 401 }
      );
    }

    const { downloadId } = await params;
    if (!downloadId) {
      return NextResponse.json(
        { error: "Download ID is required." },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const { status, failureReason } = body as {
      status?: unknown;
      failureReason?: unknown;
    };

    if (typeof status !== "string") {
      return NextResponse.json(
        { error: "A valid status string is required." },
        { status: 400 }
      );
    }

    const forwardedFor = request.headers.get("x-forwarded-for");
    const ipAddress = forwardedFor
      ? forwardedFor.split(",")[0].trim()
      : request.headers.get("x-real-ip") || "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "";

    const result = await updateDownloadStatus({
      downloadId,
      status: status as DownloadStatus,
      userId: authUser.uid,
      failureReason: typeof failureReason === "string" ? failureReason.slice(0, 500) : undefined,
      ipAddress,
      userAgent,
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error },
        { status: result.statusCode }
      );
    }

    return NextResponse.json({
      success: true,
      download: result.download,
      quota: result.quota,
    });
  } catch (error) {
    console.error("Update download status error:", error);
    return NextResponse.json(
      { error: "Failed to update download status." },
      { status: 500 }
    );
  }
}
