import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { getDatabase, ensureDatabaseIndexes } from "@/lib/database";
import {
  getUserActiveSubscription,
  getOrCreateUserQuota,
  parseClientDeviceInfo,
} from "@/lib/subscription";
import { logDownloadAudit } from "@/lib/download-manager";
import cloudinary from "@/lib/cloudinary";
import type { DownloadRecordDocument, VideoDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * GET /api/downloads
 * Returns authenticated user's download records, current subscription tier, and daily quota.
 */
export async function GET(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required to view download records." },
        { status: 401 }
      );
    }

    await ensureDatabaseIndexes();

    const db = await getDatabase();

    // 1. Fetch current subscription and quota
    const subscription = await getUserActiveSubscription(authUser.uid);
    const quota = await getOrCreateUserQuota(authUser.uid, subscription.plan);

    // 2. Fetch user's download records, sorted newest first
    const records = await db
      .collection<DownloadRecordDocument>("downloadRecords")
      .find({ userId: authUser.uid })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();

    // 3. Resolve video metadata (thumbnails, duration) from videos collection
    const videoIds = [...new Set(records.map((r) => r.videoId).filter(Boolean))];
    const videoMap = new Map<string, {
      thumbnailUrl: string;
      durationSeconds: number | null;
      category: string;
    }>();

    if (videoIds.length > 0) {
      const validObjectIds = videoIds
        .filter((id) => ObjectId.isValid(id))
        .map((id) => new ObjectId(id));

      const query = validObjectIds.length > 0
        ? { $or: [{ _id: { $in: validObjectIds } }, { storagePath: { $in: videoIds } }] }
        : { storagePath: { $in: videoIds } };

      const videos = await db
        .collection<VideoDocument>("videos")
        .find(query)
        .toArray();

      for (const v of videos) {
        const thumb = v.thumbnailPath
          ? cloudinary.url(v.thumbnailPath, { resource_type: "image", secure: true })
          : v.storagePath
          ? cloudinary.url(v.storagePath, { resource_type: "video", format: "jpg", secure: true })
          : "";

        videoMap.set(v._id.toString(), {
          thumbnailUrl: thumb,
          durationSeconds: v.durationSeconds ?? null,
          category: v.category || "General",
        });
        if (v.storagePath) {
          videoMap.set(v.storagePath, {
            thumbnailUrl: thumb,
            durationSeconds: v.durationSeconds ?? null,
            category: v.category || "General",
          });
        }
      }
    }

    const now = Date.now();

    const formattedDownloads = records.map((r) => {
      const extra = videoMap.get(r.videoId) || {
        thumbnailUrl: "",
        durationSeconds: null,
        category: "General",
      };

      const isExpired = r.downloadUrlExpiresAt
        ? new Date(r.downloadUrlExpiresAt).getTime() <= now
        : true;

      return {
        downloadId: r.downloadId,
        videoId: r.videoId,
        videoTitle: r.videoTitle,
        thumbnailUrl: extra.thumbnailUrl,
        durationSeconds: extra.durationSeconds,
        category: extra.category,
        fileSize: r.fileSize || 0,
        plan: r.plan,
        status: r.status,
        failureReason: r.failureReason || null,
        downloadUrl: r.downloadUrl || null,
        downloadUrlExpiresAt: r.downloadUrlExpiresAt?.toISOString() || null,
        isExpired,
        createdAt: r.createdAt.toISOString(),
        completedAt: r.completedAt?.toISOString() || null,
      };
    });

    return NextResponse.json({
      subscription: {
        plan: subscription.plan,
        name: subscription.planName,
        isActive: subscription.isActive,
        isExpired: subscription.isExpired,
        dailyLimit: subscription.dailyLimit,
      },
      quota: {
        plan: quota.plan,
        dailyLimit: quota.dailyLimit,
        completedToday: quota.completedDownloads,
        remainingQuota: quota.remainingQuota,
        quotaPeriodStart: quota.quotaPeriodStart.toISOString(),
        quotaResetAt: quota.quotaResetAt.toISOString(),
      },
      downloads: formattedDownloads,
    });
  } catch (error) {
    console.error("List downloads error:", error);
    return NextResponse.json(
      { error: "Failed to load download records." },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/downloads
 * Remove one or all download records for the authenticated user from history.
 */
export async function DELETE(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const url = new URL(request.url);
    const downloadId = url.searchParams.get("downloadId");
    const db = await getDatabase();

    const forwardedFor = request.headers.get("x-forwarded-for");
    const ipAddress = forwardedFor ? forwardedFor.split(",")[0].trim() : "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "";
    const { browser, device } = parseClientDeviceInfo(userAgent);

    if (downloadId) {
      const result = await db
        .collection<DownloadRecordDocument>("downloadRecords")
        .deleteOne({ downloadId, userId: authUser.uid });

      if (result.deletedCount === 0) {
        return NextResponse.json(
          { error: "Download record not found or not owned by you." },
          { status: 404 }
        );
      }

      await logDownloadAudit({
        userId: authUser.uid,
        action: "history_cleared",
        outcome: "success",
        downloadId,
        ipAddress,
        userAgent,
        browser,
        device,
        details: { target: "single_record", downloadId },
      });

      return NextResponse.json({ success: true, message: "Download record removed from history." });
    }

    // Clear all records for this user if no specific downloadId is provided
    const clearAll = url.searchParams.get("all") === "true";
    if (clearAll) {
      await db
        .collection<DownloadRecordDocument>("downloadRecords")
        .deleteMany({ userId: authUser.uid });

      await logDownloadAudit({
        userId: authUser.uid,
        action: "history_cleared",
        outcome: "success",
        ipAddress,
        userAgent,
        browser,
        device,
        details: { target: "all_records" },
      });

      return NextResponse.json({ success: true, message: "Download history cleared." });
    }

    return NextResponse.json(
      { error: "Specify downloadId or all=true." },
      { status: 400 }
    );
  } catch (error) {
    console.error("Delete download record error:", error);
    return NextResponse.json(
      { error: "Failed to delete download record." },
      { status: 500 }
    );
  }
}
