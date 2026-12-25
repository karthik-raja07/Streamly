import clientPromise from "@/lib/mongodb";
import type {
  Collection,
  CreateIndexesOptions,
  Db,
  IndexSpecification,
} from "mongodb";

let indexesPromise: Promise<void> | null = null;

export async function getDatabase(): Promise<Db> {
  const client = await clientPromise;

  return client.db(
    process.env.MONGODB_DB || "youtube"
  );
}

async function safeCreateIndex(
  collection: Collection,
  key: IndexSpecification,
  options?: CreateIndexesOptions
): Promise<void> {
  try {
    await collection.createIndex(key, options);
  } catch (error: unknown) {
    // If the index already exists under a default or alternate name (MongoDB code 85: IndexOptionsConflict),
    // or if another process created it concurrently, treat it as satisfied.
    const err = error as { code?: number; codeName?: string; message?: string };
    if (err?.code === 85 || err?.codeName === "IndexOptionsConflict" || err?.code === 11000) {
      return;
    }
    console.warn(
      `Index creation notice on "${collection.collectionName}":`,
      err?.message || error
    );
  }
}

export async function ensureDatabaseIndexes(): Promise<void> {
  if (!indexesPromise) {
    indexesPromise = (async () => {
      const db = await getDatabase();

      await Promise.all([
        // One channel per Firebase account.
        safeCreateIndex(
          db.collection("channels"),
          { ownerUid: 1 },
          { unique: true, name: "unique_channel_owner" }
        ),

        // Efficient channel lookup.
        safeCreateIndex(
          db.collection("channels"),
          { createdAt: -1 },
          { name: "channels_created_at" }
        ),

        // Video lookup by channel.
        safeCreateIndex(
          db.collection("videos"),
          { channelId: 1, createdAt: -1 },
          { name: "videos_by_channel" }
        ),

        // Video lookup by owner.
        safeCreateIndex(
          db.collection("videos"),
          { ownerUid: 1, createdAt: -1 },
          { name: "videos_by_owner" }
        ),

        // Public video feed.
        safeCreateIndex(
          db.collection("videos"),
          { visibility: 1, createdAt: -1 },
          { name: "public_video_feed" }
        ),

        // Watch Later unique per user and video.
        safeCreateIndex(
          db.collection("watchLater"),
          { userId: 1, videoId: 1 },
          { unique: true, name: "unique_watch_later" }
        ),

        // Watch history lookup.
        safeCreateIndex(
          db.collection("watchHistory"),
          { userId: 1, watchedAt: -1 },
          { name: "watch_history_lookup" }
        ),

        safeCreateIndex(
          db.collection("watchHistory"),
          { userId: 1, videoId: 1 },
          { name: "watch_history_user_video" }
        ),

        // Subscriptions unique per user and channel.
        safeCreateIndex(
          db.collection("subscriptions"),
          { userId: 1, channel: 1 },
          { unique: true, name: "unique_subscriptions" }
        ),

        // Reactions unique per video and user.
        safeCreateIndex(
          db.collection("videoReactions"),
          { videoId: 1, userId: 1 },
          { unique: true }
        ),

        // Comments indexes
        safeCreateIndex(
          db.collection("comments"),
          { videoId: 1, parentCommentId: 1, createdAt: -1 },
          { name: "comments_by_video_newest" }
        ),

        safeCreateIndex(
          db.collection("comments"),
          { videoId: 1, parentCommentId: 1, likeCount: -1, createdAt: -1 },
          { name: "comments_by_video_top" }
        ),

        safeCreateIndex(
          db.collection("comments"),
          { parentCommentId: 1, createdAt: 1 },
          { name: "replies_by_parent" }
        ),

        safeCreateIndex(
          db.collection("comments"),
          { videoId: 1, parentCommentId: 1, createdAt: 1 },
          { name: "comments_by_video_oldest" }
        ),

        safeCreateIndex(
          db.collection("comments"),
          { userId: 1, createdAt: -1 },
          { name: "comments_by_user" }
        ),

        // Comment reactions indexes
        safeCreateIndex(
          db.collection("commentReactions"),
          { commentId: 1, userId: 1 },
          { unique: true, name: "unique_comment_reaction" }
        ),

        safeCreateIndex(
          db.collection("commentReactions"),
          { userId: 1, commentId: 1 },
          { name: "comment_reactions_by_user" }
        ),

        // Comment translations cache index (Part 2)
        safeCreateIndex(
          db.collection("commentTranslations"),
          { commentId: 1, targetLanguage: 1, version: 1 },
          { unique: true, name: "unique_comment_translation" }
        ),

        // User preferences index (Part 2)
        safeCreateIndex(
          db.collection("userPreferences"),
          { userId: 1 },
          { unique: true, name: "unique_user_preferences" }
        ),

        // Comment reports indexes (Part 3)
        safeCreateIndex(
          db.collection("commentReports"),
          { commentId: 1, reporterId: 1 },
          { unique: true, name: "unique_user_comment_report" }
        ),

        safeCreateIndex(
          db.collection("commentReports"),
          { status: 1, createdAt: -1 },
          { name: "comment_reports_by_status" }
        ),

        safeCreateIndex(
          db.collection("commentReports"),
          { commentId: 1, createdAt: -1 },
          { name: "comment_reports_by_comment" }
        ),

        // Moderation audit logs indexes (Part 3)
        safeCreateIndex(
          db.collection("moderationAuditLogs"),
          { commentId: 1, createdAt: -1 },
          { name: "audit_logs_by_comment" }
        ),

        safeCreateIndex(
          db.collection("moderationAuditLogs"),
          { moderatorId: 1, createdAt: -1 },
          { name: "audit_logs_by_moderator" }
        ),

        // Rate limiting index (Part 3)
        safeCreateIndex(
          db.collection("rateLimits"),
          { userId: 1, action: 1 },
          { unique: true, name: "unique_user_action_ratelimit" }
        ),

        // Comments moderation status index (Part 3)
        safeCreateIndex(
          db.collection("comments"),
          { moderationStatus: 1, createdAt: -1 },
          { name: "comments_by_moderation_status" }
        ),

        // Video Downloads Indexes (Task 2)
        safeCreateIndex(
          db.collection("downloadRecords"),
          { downloadId: 1 },
          { unique: true, name: "unique_download_id" }
        ),

        safeCreateIndex(
          db.collection("downloadRecords"),
          { userId: 1, createdAt: -1 },
          { name: "downloads_by_user" }
        ),

        safeCreateIndex(
          db.collection("downloadRecords"),
          { videoId: 1, createdAt: -1 },
          { name: "downloads_by_video" }
        ),

        safeCreateIndex(
          db.collection("downloadRecords"),
          { userId: 1, videoId: 1, createdAt: -1 },
          { name: "downloads_user_video" }
        ),

        // Download Quotas Indexes (Task 2)
        safeCreateIndex(
          db.collection("downloadQuotas"),
          { userId: 1 },
          { unique: true, name: "unique_user_download_quota" }
        ),

        safeCreateIndex(
          db.collection("downloadQuotas"),
          { quotaResetAt: 1 },
          { name: "quota_reset_lookup" }
        ),

        // User Subscriptions Indexes (Task 2 & Task 3)
        safeCreateIndex(
          db.collection("userSubscriptions"),
          { userId: 1 },
          { unique: true, name: "unique_user_subscription" }
        ),

        safeCreateIndex(
          db.collection("userSubscriptions"),
          { status: 1, currentPeriodEnd: 1 },
          { name: "active_subscriptions_lookup" }
        ),

        safeCreateIndex(
          db.collection("userSubscriptions"),
          { status: 1, renewalDate: 1 },
          { name: "subscription_renewals_lookup" }
        ),

        safeCreateIndex(
          db.collection("userSubscriptions"),
          { razorpayOrderId: 1 },
          { sparse: true, name: "subscription_razorpay_order_lookup" }
        ),

        // Subscription Billing History Indexes (Task 3 Part 2)
        safeCreateIndex(
          db.collection("subscriptionBillingHistory"),
          { userId: 1, createdAt: -1 },
          { name: "billing_history_by_user" }
        ),

        safeCreateIndex(
          db.collection("subscriptionBillingHistory"),
          { invoiceNumber: 1 },
          { unique: true, sparse: true, name: "unique_billing_invoice" }
        ),

        safeCreateIndex(
          db.collection("subscriptionBillingHistory"),
          { razorpayPaymentId: 1 },
          { sparse: true, name: "billing_history_payment_id" }
        ),

        safeCreateIndex(
          db.collection("subscriptionBillingHistory"),
          { razorpayOrderId: 1 },
          { sparse: true, name: "billing_history_order_id" }
        ),

        // Payment Orders Indexes (Task 4 security binding)
        safeCreateIndex(
          db.collection("paymentOrders"),
          { orderId: 1 },
          { unique: true, name: "unique_payment_order_id" }
        ),
        safeCreateIndex(
          db.collection("paymentOrders"),
          { userId: 1, createdAt: -1 },
          { name: "payment_orders_by_user" }
        ),

        // Subscription Notifications Indexes (Task 3 Part 3)
        safeCreateIndex(
          db.collection("subscriptionNotifications"),
          { userId: 1, createdAt: -1 },
          { name: "sub_notifications_by_user" }
        ),

        safeCreateIndex(
          db.collection("subscriptionNotifications"),
          { userId: 1, eventKey: 1 },
          { unique: true, sparse: true, name: "unique_sub_notification_event" }
        ),

        // Subscription Email Logs Indexes (Task 3 Part 3)
        safeCreateIndex(
          db.collection("subscriptionEmailLogs"),
          { userId: 1, createdAt: -1 },
          { name: "sub_emails_by_user" }
        ),

        safeCreateIndex(
          db.collection("subscriptionEmailLogs"),
          { eventKey: 1 },
          { unique: true, sparse: true, name: "unique_sub_email_event" }
        ),

        safeCreateIndex(
          db.collection("subscriptionEmailLogs"),
          { invoiceNumber: 1 },
          { sparse: true, name: "sub_emails_by_invoice" }
        ),

        // Download Audit Logs Indexes (Task 2 Part 3)
        safeCreateIndex(
          db.collection("downloadAuditLogs"),
          { userId: 1, createdAt: -1 },
          { name: "download_audit_by_user" }
        ),

        safeCreateIndex(
          db.collection("downloadAuditLogs"),
          { action: 1, createdAt: -1 },
          { name: "download_audit_by_action" }
        ),

        safeCreateIndex(
          db.collection("downloadAuditLogs"),
          { downloadId: 1 },
          { name: "download_audit_by_download_id" }
        ),

        // User Devices Indexes (Task 2 Part 3)
        safeCreateIndex(
          db.collection("userDevices"),
          { userId: 1, deviceId: 1 },
          { unique: true, name: "unique_user_device" }
        ),

        safeCreateIndex(
          db.collection("userDevices"),
          { userId: 1, registeredAt: -1 },
          { name: "user_devices_by_user" }
        ),

        // Login Activity Indexes (Task 4 Part 2)
        safeCreateIndex(
          db.collection("loginActivity"),
          { userId: 1, createdAt: -1 },
          { name: "login_activity_by_user" }
        ),
        safeCreateIndex(
          db.collection("loginActivity"),
          { userId: 1, status: 1, createdAt: -1 },
          { name: "login_activity_by_user_status" }
        ),
        safeCreateIndex(
          db.collection("loginActivity"),
          { attemptedEmail: 1, status: 1, createdAt: -1 },
          { sparse: true, name: "login_activity_by_attempted_email" }
        ),
        safeCreateIndex(
          db.collection("loginActivity"),
          { loginEventKey: 1 },
          { unique: true, sparse: true, name: "unique_login_event_key" }
        ),
        safeCreateIndex(
          db.collection("loginActivity"),
          { sessionId: 1 },
          { name: "login_activity_by_session" }
        ),

        // User Sessions Indexes (Task 4 Part 2)
        safeCreateIndex(
          db.collection("userSessions"),
          { userId: 1, isActive: 1, lastActiveAt: -1 },
          { name: "user_sessions_by_user" }
        ),
        safeCreateIndex(
          db.collection("userSessions"),
          { userId: 1, authTime: 1, isActive: 1 },
          { sparse: true, name: "user_sessions_by_auth_time" }
        ),
        safeCreateIndex(
          db.collection("userSessions"),
          { sessionId: 1 },
          { unique: true, name: "unique_user_session" }
        ),

        // Trusted Devices Indexes (Task 4 Part 3)
        safeCreateIndex(
          db.collection("trustedDevices"),
          { userId: 1, deviceTokenHash: 1 },
          { unique: true, name: "unique_trusted_device_token" }
        ),
        safeCreateIndex(
          db.collection("trustedDevices"),
          { userId: 1, isActive: 1, expiresAt: 1 },
          { name: "trusted_devices_by_user" }
        ),

        // OTP Challenges Indexes (Task 4 Part 3)
        safeCreateIndex(
          db.collection("otpChallenges"),
          { challengeId: 1 },
          { unique: true, name: "unique_otp_challenge_id" }
        ),
        safeCreateIndex(
          db.collection("otpChallenges"),
          { userId: 1, sessionId: 1, status: 1, createdAt: -1 },
          { name: "otp_challenges_lookup" }
        ),
        safeCreateIndex(
          db.collection("otpChallenges"),
          { expiresAt: 1 },
          { expireAfterSeconds: 86400, name: "otp_challenges_ttl" }
        ),

        // OTP Activity Logs Indexes (Task 4 Part 3)
        safeCreateIndex(
          db.collection("otpActivityLogs"),
          { userId: 1, createdAt: -1 },
          { name: "otp_activity_by_user" }
        ),

        // User Profiles Indexes (Auth & Registration)
        safeCreateIndex(
          db.collection("users"),
          { uid: 1 },
          { unique: true, name: "unique_user_uid" }
        ),
        safeCreateIndex(
          db.collection("users"),
          { email: 1 },
          { unique: true, sparse: true, name: "unique_user_email" }
        ),

        // Auth Email Logs Indexes
        safeCreateIndex(
          db.collection("authEmailLogs"),
          { userId: 1, createdAt: -1 },
          { name: "auth_emails_by_user" }
        ),
        safeCreateIndex(
          db.collection("authEmailLogs"),
          { eventKey: 1 },
          { unique: true, sparse: true, name: "unique_auth_email_event" }
        ),

        // Video Meetings & WebRTC Signaling Indexes (Task 6 Part 1)
        safeCreateIndex(
          db.collection("videoMeetings"),
          { meetingId: 1 },
          { unique: true, name: "unique_meeting_id" }
        ),
        safeCreateIndex(
          db.collection("videoMeetings"),
          { hostUid: 1, createdAt: -1 },
          { name: "meetings_by_host" }
        ),
        safeCreateIndex(
          db.collection("callSignals"),
          { meetingId: 1, createdAt: 1 },
          { name: "signals_by_meeting_time" }
        ),
        safeCreateIndex(
          db.collection("callSignals"),
          { createdAt: 1 },
          { expireAfterSeconds: 3600, name: "call_signals_ttl" }
        ),
        safeCreateIndex(
          db.collection("callMessages"),
          { meetingId: 1, createdAt: 1 },
          { name: "call_messages_by_meeting_time" }
        ),
        safeCreateIndex(
          db.collection("callRecordings"),
          { meetingId: 1, createdAt: -1 },
          { name: "call_recordings_by_meeting_time" }
        ),
      ]);
    })().catch((error) => {
      indexesPromise = null;
      console.error("Index assurance failed:", error);
    });
  }

  return indexesPromise;
}
