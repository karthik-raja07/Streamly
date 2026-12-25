/**
 * STREAMLY SECURE VIDEO DOWNLOAD MANAGER
 *
 * Implements server-side authorization, quota verification, duplicate protection,
 * Cloudinary secure URL generation, and atomic download status lifecycle tracking.
 */

import crypto from "crypto";
import { ObjectId } from "mongodb";
import cloudinary from "@/lib/cloudinary";
import { getDatabase } from "./database";
import {
  getUserActiveSubscription,
  getOrCreateUserQuota,
  parseClientDeviceInfo,
  getKolkataDayBounds,
  SUBSCRIPTION_PLANS,
  verifyAndRegisterDevice,
} from "./subscription";
import type {
  DownloadRecordDocument,
  DownloadQuotaDocument,
  DownloadStatus,
  VideoDocument,
  DownloadAuditLogDocument,
  DownloadAuditAction,
} from "./models";

// Duplicate protection window: 5 minutes (300,000 ms)
export const DUPLICATE_PROTECTION_WINDOW_MS = 5 * 60 * 1000;

// Download token expiration: 15 minutes (900,000 ms)
export const DOWNLOAD_URL_EXPIRATION_MS = 15 * 60 * 1000;

/**
 * Persists an immutable security audit record for download authorization,
 * device registration, status changes, or quota events.
 * Users cannot edit or delete records in this collection.
 */
export async function logDownloadAudit(
  entry: Omit<DownloadAuditLogDocument, "_id" | "createdAt">
): Promise<void> {
  try {
    const db = await getDatabase();
    await db.collection<DownloadAuditLogDocument>("downloadAuditLogs").insertOne({
      _id: new ObjectId(),
      ...entry,
      createdAt: new Date(),
    });
  } catch (err) {
    console.error("Failed to insert download audit log:", err);
  }
}

/**
 * Detects suspicious repeated download requests (e.g. > 10 requests within 60s).
 */
export async function detectSuspiciousBurst(
  userId: string,
  ipAddress: string
): Promise<boolean> {
  try {
    const db = await getDatabase();
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
    const count = await db
      .collection<DownloadAuditLogDocument>("downloadAuditLogs")
      .countDocuments({
        $or: [{ userId }, { ipAddress }],
        action: { $in: ["authorize_attempt", "authorize_granted", "session_reused"] },
        createdAt: { $gte: oneMinuteAgo },
      });
    return count >= 10;
  } catch {
    return false;
  }
}

export interface AuthorizeDownloadParams {
  userId: string;
  videoId: string;
  clientRequestId?: string;
  ipAddress?: string;
  userAgent?: string;
  deviceId?: string;
  deviceName?: string;
  retryDownloadId?: string;
}

export interface AuthorizeDownloadResult {
  authorized: boolean;
  statusCode: number;
  error?: string;
  downloadId?: string;
  downloadUrl?: string;
  expiresAt?: string;
  video?: {
    id: string;
    title: string;
    fileSize: number;
    mimeType: string;
    durationSeconds: number | null;
  };
  quota?: {
    plan: string;
    planName: string;
    dailyLimit: number;
    completedToday: number;
    remainingQuota: number;
    quotaResetAt: string;
  };
  deviceInfo?: {
    deviceId: string;
    deviceCount: number;
    deviceLimit: number;
  };
  isReusedSession?: boolean;
}

/**
 * Authorizes a video download request after validating authentication, video accessibility,
 * active subscription tier, daily quota availability, and duplicate request protection.
 */
export async function authorizeVideoDownload({
  userId,
  videoId,
  clientRequestId,
  ipAddress = "127.0.0.1",
  userAgent = "",
  deviceId,
  deviceName,
  retryDownloadId,
}: AuthorizeDownloadParams): Promise<AuthorizeDownloadResult> {
  const db = await getDatabase();
  const now = new Date();
  const { browser, device } = parseClientDeviceInfo(userAgent);

  // 1. Validate userId & videoId format
  if (!userId || typeof userId !== "string" || !userId.trim()) {
    return {
      authorized: false,
      statusCode: 401,
      error: "Authentication required to download videos.",
    };
  }

  if (!videoId || typeof videoId !== "string" || !videoId.trim()) {
    return {
      authorized: false,
      statusCode: 400,
      error: "A valid video ID is required.",
    };
  }

  const cleanVideoId = videoId.trim();

  // 2. Suspicious Burst Activity Protection (> 10 requests / min)
  const isSuspiciousBurst = await detectSuspiciousBurst(userId, ipAddress);
  if (isSuspiciousBurst) {
    await logDownloadAudit({
      userId,
      action: "suspicious_burst_detected",
      outcome: "rate_limited",
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId,
      details: { reason: "Rapid consecutive download authorization requests exceeding threshold" },
    });
    return {
      authorized: false,
      statusCode: 429,
      error: "Too many rapid download requests detected. Please wait a moment before trying again.",
    };
  }

  // 3. Fetch Video from MongoDB
  const videoQuery = ObjectId.isValid(cleanVideoId)
    ? { $or: [{ _id: new ObjectId(cleanVideoId) }, { storagePath: cleanVideoId }] }
    : { storagePath: cleanVideoId };

  const video = await db.collection<VideoDocument>("videos").findOne(videoQuery);

  if (
    !video ||
    (video as { status?: string }).status === "deleted" ||
    (video as { isDeleted?: boolean }).isDeleted
  ) {
    await logDownloadAudit({
      userId,
      action: "authorize_denied",
      outcome: "denied",
      videoId: cleanVideoId,
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId,
      details: { reason: "Video not found or is deleted/unavailable" },
    });
    return {
      authorized: false,
      statusCode: 404,
      error: "Video not found or is no longer available.",
    };
  }

  // 4. Accessibility Check: Private video check
  if (video.visibility === "private" && video.ownerUid !== userId) {
    await logDownloadAudit({
      userId,
      action: "authorize_denied",
      outcome: "denied",
      videoId: video._id.toString(),
      videoTitle: video.title,
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId,
      details: { reason: "Private video access forbidden for non-owner" },
    });
    return {
      authorized: false,
      statusCode: 403,
      error: "You do not have permission to download this private video.",
    };
  }

  // 5. Eligibility Check: Cannot download live streams or empty media
  if (video.isLive || video.storagePath === "live_stream" || !video.storagePath) {
    await logDownloadAudit({
      userId,
      action: "authorize_denied",
      outcome: "denied",
      videoId: video._id.toString(),
      videoTitle: video.title,
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId,
      details: { reason: "Live stream or unrendered media cannot be downloaded" },
    });
    return {
      authorized: false,
      statusCode: 400,
      error: "Live streams and broadcast media cannot be downloaded.",
    };
  }

  // 6. Subscription & Quota Check
  const subscription = await getUserActiveSubscription(userId);
  const quota = await getOrCreateUserQuota(userId, subscription.plan);

  // 7. Registered Device Verification & Limit Enforcement
  const deviceVerification = await verifyAndRegisterDevice({
    userId,
    deviceId,
    deviceName,
    browser,
    device,
    ipAddress,
    plan: subscription.plan,
  });

  if (!deviceVerification.allowed) {
    await logDownloadAudit({
      userId,
      action: "device_limit_exceeded",
      outcome: "denied",
      videoId: video._id.toString(),
      videoTitle: video.title,
      plan: subscription.plan,
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId,
      details: {
        error: deviceVerification.error,
        deviceCount: deviceVerification.deviceCount,
        deviceLimit: deviceVerification.deviceLimit,
      },
    });
    return {
      authorized: false,
      statusCode: 403,
      error: deviceVerification.error,
      deviceInfo: {
        deviceId: deviceId || "unknown",
        deviceCount: deviceVerification.deviceCount,
        deviceLimit: deviceVerification.deviceLimit,
      },
    };
  }

  // 8. Duplicate Protection Check (5-minute sliding window)
  // If an existing valid authorized or completed session exists within the window, return it
  const duplicateCutoff = new Date(now.getTime() - DUPLICATE_PROTECTION_WINDOW_MS);

  const existingDownload = await db
    .collection<DownloadRecordDocument>("downloadRecords")
    .findOne({
      userId,
      videoId: video._id.toString(),
      createdAt: { $gte: duplicateCutoff },
      status: { $in: ["authorized", "in_progress", "completed"] },
    });

  const cleanTitle = (video.title || "video")
    .replace(/[^a-zA-Z0-9_\-\s]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 60);

  if (
    existingDownload &&
    existingDownload.downloadUrl &&
    existingDownload.downloadUrlExpiresAt &&
    new Date(existingDownload.downloadUrlExpiresAt).getTime() > now.getTime()
  ) {
    await logDownloadAudit({
      userId,
      action: "session_reused",
      outcome: "success",
      downloadId: existingDownload.downloadId,
      videoId: video._id.toString(),
      videoTitle: video.title,
      plan: subscription.plan,
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId: deviceVerification.registeredDevice?.deviceId,
      details: { originalCreatedAt: existingDownload.createdAt },
    });

    return {
      authorized: true,
      statusCode: 200,
      downloadId: existingDownload.downloadId,
      downloadUrl: existingDownload.downloadUrl,
      expiresAt: existingDownload.downloadUrlExpiresAt.toISOString(),
      isReusedSession: true,
      video: {
        id: video._id.toString(),
        title: video.title,
        fileSize: video.fileSize || 0,
        mimeType: video.mimeType || "video/mp4",
        durationSeconds: video.durationSeconds,
      },
      quota: {
        plan: quota.plan,
        planName: subscription.planName,
        dailyLimit: quota.dailyLimit,
        completedToday: quota.completedDownloads,
        remainingQuota: quota.remainingQuota,
        quotaResetAt: quota.quotaResetAt.toISOString(),
      },
      deviceInfo: {
        deviceId: deviceVerification.registeredDevice?.deviceId || "default",
        deviceCount: deviceVerification.deviceCount,
        deviceLimit: deviceVerification.deviceLimit,
      },
    };
  }

  // 9. Retry of Eligible Failed/Interrupted Download
  // If user is retrying an explicitly failed or interrupted download, allow retry without double counting
  let isRetryingEligible = false;
  if (retryDownloadId) {
    const priorDownload = await db
      .collection<DownloadRecordDocument>("downloadRecords")
      .findOne({ downloadId: retryDownloadId, userId });
    if (priorDownload && ["failed", "interrupted"].includes(priorDownload.status)) {
      isRetryingEligible = true;
    }
  }

  // 10. Check Daily Quota Availability
  if (!isRetryingEligible && (quota.remainingQuota <= 0 || quota.completedDownloads >= quota.dailyLimit)) {
    await logDownloadAudit({
      userId,
      action: "authorize_denied",
      outcome: "denied",
      videoId: video._id.toString(),
      videoTitle: video.title,
      plan: subscription.plan,
      ipAddress,
      userAgent,
      browser,
      device,
      deviceId: deviceVerification.registeredDevice?.deviceId,
      details: { reason: "Daily download quota exhausted" },
    });

    return {
      authorized: false,
      statusCode: 429,
      error: `Daily download limit reached for your ${subscription.planName} plan (${quota.dailyLimit} downloads/day). Quota resets at midnight Asia/Kolkata.`,
      quota: {
        plan: quota.plan,
        planName: subscription.planName,
        dailyLimit: quota.dailyLimit,
        completedToday: quota.completedDownloads,
        remainingQuota: 0,
        quotaResetAt: quota.quotaResetAt.toISOString(),
      },
      deviceInfo: {
        deviceId: deviceVerification.registeredDevice?.deviceId || "default",
        deviceCount: deviceVerification.deviceCount,
        deviceLimit: deviceVerification.deviceLimit,
      },
    };
  }

  // 11. In-Flight Concurrency Capacity Check
  // Prevent spinning up 10 simultaneous tabs to bypass daily limit
  if (!isRetryingEligible) {
    const { periodStart } = getKolkataDayBounds(now);
    const activeInFlight = await db
      .collection<DownloadRecordDocument>("downloadRecords")
      .countDocuments({
        userId,
        createdAt: {
          $gte: periodStart,
          $gt: new Date(now.getTime() - DOWNLOAD_URL_EXPIRATION_MS),
        },
        status: { $in: ["authorized", "in_progress"] },
        videoId: { $ne: video._id.toString() },
      });

    if (quota.completedDownloads + activeInFlight >= quota.dailyLimit) {
      await logDownloadAudit({
        userId,
        action: "authorize_denied",
        outcome: "rate_limited",
        videoId: video._id.toString(),
        videoTitle: video.title,
        plan: subscription.plan,
        ipAddress,
        userAgent,
        browser,
        device,
        deviceId: deviceVerification.registeredDevice?.deviceId,
        details: {
          reason: "Concurrent in-flight downloads capacity reached",
          activeInFlight,
          completedToday: quota.completedDownloads,
          dailyLimit: quota.dailyLimit,
        },
      });

      return {
        authorized: false,
        statusCode: 429,
        error: `Download capacity reached (${quota.dailyLimit} daily downloads). You have downloads currently in progress. Please wait for them to finish.`,
        quota: {
          plan: quota.plan,
          planName: subscription.planName,
          dailyLimit: quota.dailyLimit,
          completedToday: quota.completedDownloads,
          remainingQuota: 0,
          quotaResetAt: quota.quotaResetAt.toISOString(),
        },
      };
    }
  }

  // 12. Generate Cloudinary Secure Download URL
  const downloadId = crypto.randomUUID();
  const requestId = clientRequestId && clientRequestId.trim() ? clientRequestId.trim() : downloadId;
  const expiresAt = new Date(now.getTime() + DOWNLOAD_URL_EXPIRATION_MS);

  // Cloudinary attachment delivery format
  const extension = (video.mimeType?.split("/")[1] || "mp4").replace("x-matroska", "mkv");

  const secureDownloadUrl = cloudinary.url(video.storagePath, {
    resource_type: "video",
    secure: true,
    format: extension,
    flags: `attachment:${cleanTitle}`,
  });

  // 13. Record Download Attempt with Status: "authorized"
  const downloadRecord: DownloadRecordDocument = {
    _id: new ObjectId(),
    downloadId,
    userId,
    videoId: video._id.toString(),
    videoTitle: video.title,
    plan: subscription.plan,
    status: "authorized",
    fileSize: video.fileSize || 0,
    ipAddress,
    userAgent,
    browser,
    device,
    clientRequestId: requestId,
    videoAccessibility: video.visibility,
    downloadUrl: secureDownloadUrl,
    downloadUrlExpiresAt: expiresAt,
    createdAt: now,
    updatedAt: now,
  };

  await db.collection<DownloadRecordDocument>("downloadRecords").insertOne(downloadRecord);

  // 14. Log Successful Authorization to Audit Log
  await logDownloadAudit({
    userId,
    action: isRetryingEligible ? "authorize_granted" : "authorize_granted",
    outcome: "success",
    downloadId,
    videoId: video._id.toString(),
    videoTitle: video.title,
    plan: subscription.plan,
    ipAddress,
    userAgent,
    browser,
    device,
    deviceId: deviceVerification.registeredDevice?.deviceId,
    details: {
      isRetry: isRetryingEligible,
      expiresAt: expiresAt.toISOString(),
    },
  });

  return {
    authorized: true,
    statusCode: 200,
    downloadId,
    downloadUrl: secureDownloadUrl,
    expiresAt: expiresAt.toISOString(),
    isReusedSession: false,
    video: {
      id: video._id.toString(),
      title: video.title,
      fileSize: video.fileSize || 0,
      mimeType: video.mimeType || "video/mp4",
      durationSeconds: video.durationSeconds,
    },
    quota: {
      plan: quota.plan,
      planName: subscription.planName,
      dailyLimit: quota.dailyLimit,
      completedToday: quota.completedDownloads,
      remainingQuota: quota.remainingQuota,
      quotaResetAt: quota.quotaResetAt.toISOString(),
    },
    deviceInfo: {
      deviceId: deviceVerification.registeredDevice?.deviceId || "default",
      deviceCount: deviceVerification.deviceCount,
      deviceLimit: deviceVerification.deviceLimit,
    },
  };
}

export interface UpdateDownloadStatusParams {
  downloadId: string;
  status: DownloadStatus;
  userId: string;
  failureReason?: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface UpdateDownloadStatusResult {
  success: boolean;
  statusCode: number;
  error?: string;
  download?: {
    downloadId: string;
    status: DownloadStatus;
    completedAt?: string;
  };
  quota?: {
    completedToday: number;
    remainingQuota: number;
  };
}

/**
 * Updates download status through its lifecycle.
 * Atomically consumes quota ONLY when transitioning to "completed".
 * Failed and interrupted downloads never consume quota.
 * Completed downloads cannot be reverted to failed/interrupted.
 */
export async function updateDownloadStatus({
  downloadId,
  status,
  userId,
  failureReason,
  ipAddress = "127.0.0.1",
  userAgent = "",
}: UpdateDownloadStatusParams): Promise<UpdateDownloadStatusResult> {
  const db = await getDatabase();
  const now = new Date();
  const { browser, device } = parseClientDeviceInfo(userAgent);

  if (!downloadId || typeof downloadId !== "string") {
    return {
      success: false,
      statusCode: 400,
      error: "Valid download ID is required.",
    };
  }

  const validStatuses: DownloadStatus[] = [
    "authorized",
    "in_progress",
    "completed",
    "failed",
    "interrupted",
    "rejected",
  ];

  if (!validStatuses.includes(status)) {
    return {
      success: false,
      statusCode: 400,
      error: `Invalid status. Permitted values: ${validStatuses.join(", ")}`,
    };
  }

  // Find the record
  const download = await db
    .collection<DownloadRecordDocument>("downloadRecords")
    .findOne({ downloadId });

  if (!download) {
    return {
      success: false,
      statusCode: 404,
      error: "Download record not found.",
    };
  }

  // Verify ownership
  if (download.userId !== userId) {
    await logDownloadAudit({
      userId,
      action: "status_change",
      outcome: "denied",
      downloadId,
      videoId: download.videoId,
      ipAddress,
      userAgent,
      browser,
      device,
      details: { reason: "User does not own download record" },
    });

    return {
      success: false,
      statusCode: 403,
      error: "Access denied. You do not own this download record.",
    };
  }

  // Prevent completed records from being manipulated
  if (download.status === "completed" && status !== "completed") {
    return {
      success: false,
      statusCode: 400,
      error: "Cannot change the status of an already completed download.",
    };
  }

  // If already completed, make idempotent
  if (download.status === "completed" && status === "completed") {
    const quota = await getOrCreateUserQuota(userId, download.plan);
    return {
      success: true,
      statusCode: 200,
      download: {
        downloadId,
        status: "completed",
        completedAt: download.completedAt?.toISOString(),
      },
      quota: {
        completedToday: quota.completedDownloads,
        remainingQuota: quota.remainingQuota,
      },
    };
  }

  // Handling completion: Atomically consume quota
  let completedToday = 0;
  let remainingQuota = 0;

  if (status === "completed" && download.status !== "completed") {
    const { periodStart } = getKolkataDayBounds(now);
    const sub = await getUserActiveSubscription(userId);
    const planLimit = SUBSCRIPTION_PLANS[sub.plan].dailyDownloadLimit;

    // Atomic increment conditional on remaining quota to prevent concurrent over-downloading
    const quotaResult = await db.collection<DownloadQuotaDocument>("downloadQuotas").findOneAndUpdate(
      {
        userId,
        quotaPeriodStart: periodStart,
        completedDownloads: { $lt: planLimit },
      },
      {
        $inc: { completedDownloads: 1 },
        $set: { lastUpdated: now },
      },
      { returnDocument: "after" }
    );

    if (!quotaResult) {
      // Either quota record didn't exist for today, or limit was exceeded concurrently
      const currentQuota = await getOrCreateUserQuota(userId, sub.plan);
      if (currentQuota.completedDownloads >= currentQuota.dailyLimit) {
        // Mark download as rejected due to quota exhaustion
        await db.collection<DownloadRecordDocument>("downloadRecords").updateOne(
          { downloadId },
          {
            $set: {
              status: "rejected",
              failureReason: "Daily quota exhausted prior to download completion.",
              updatedAt: now,
            },
          }
        );

        await logDownloadAudit({
          userId,
          action: "download_failed",
          outcome: "rate_limited",
          downloadId,
          videoId: download.videoId,
          videoTitle: download.videoTitle,
          plan: sub.plan,
          ipAddress,
          userAgent,
          browser,
          device,
          details: { reason: "Atomic quota exhaustion at completion time" },
        });

        return {
          success: false,
          statusCode: 429,
          error: "Daily download limit exceeded. Quota could not be consumed.",
        };
      }

      // Record exists and has space, increment now
      await db.collection<DownloadQuotaDocument>("downloadQuotas").updateOne(
        { userId, quotaPeriodStart: periodStart },
        {
          $inc: { completedDownloads: 1 },
          $set: { lastUpdated: now },
        }
      );
    }

    // Refresh updated quota document to recalculate remainingQuota accurately
    const updatedQuota = await db
      .collection<DownloadQuotaDocument>("downloadQuotas")
      .findOne({ userId, quotaPeriodStart: periodStart });

    if (updatedQuota) {
      const remaining = Math.max(0, updatedQuota.dailyLimit - updatedQuota.completedDownloads);
      await db.collection<DownloadQuotaDocument>("downloadQuotas").updateOne(
        { _id: updatedQuota._id },
        { $set: { remainingQuota: remaining } }
      );
      completedToday = updatedQuota.completedDownloads;
      remainingQuota = remaining;
    }
  }

  // Update download record
  const updateFields: Partial<DownloadRecordDocument> = {
    status,
    updatedAt: now,
    ...(status === "completed" ? { completedAt: now } : {}),
    ...(failureReason ? { failureReason } : {}),
  };

  await db.collection<DownloadRecordDocument>("downloadRecords").updateOne(
    { downloadId },
    { $set: updateFields }
  );

  // Write corresponding security audit log entry
  const auditAction: DownloadAuditAction =
    status === "completed"
      ? "download_completed"
      : status === "failed"
      ? "download_failed"
      : status === "interrupted"
      ? "download_interrupted"
      : "status_change";

  await logDownloadAudit({
    userId,
    action: auditAction,
    outcome: status === "completed" ? "success" : status === "failed" ? "error" : "warning",
    downloadId,
    videoId: download.videoId,
    videoTitle: download.videoTitle,
    plan: download.plan,
    ipAddress,
    userAgent,
    browser,
    device,
    details: {
      newStatus: status,
      previousStatus: download.status,
      ...(failureReason ? { failureReason } : {}),
    },
  });

  return {
    success: true,
    statusCode: 200,
    download: {
      downloadId,
      status,
      completedAt: status === "completed" ? now.toISOString() : undefined,
    },
    ...(status === "completed"
      ? {
          quota: {
            completedToday,
            remainingQuota,
          },
        }
      : {}),
  };
}
