/**
 * STREAMLY SERVER-SIDE RATE LIMITING & FLOOD PROTECTION
 *
 * Enforces per-user rate limiting, burst protection, progressive cooldown penalties,
 * duplicate comment detection, and CAPTCHA escalation for comment submissions.
 */

import { getDatabase } from "./database";
import type { CommentDocument, RateLimitDocument } from "./models";

export interface RateLimitCheckResult {
  allowed: boolean;
  reason?: string;
  retryAfterSeconds?: number;
  requiresCaptcha?: boolean;
  violationCount?: number;
}

// Configurable thresholds
const MIN_GAP_SECONDS = 3; // Minimum time between consecutive comments
const MAX_COMMENTS_PER_MINUTE = 5; // Maximum comments per 60-second window
const WINDOW_MS = 60 * 1000;

// Progressive cooldowns in seconds
const PROGRESSIVE_COOLDOWNS = [
  30, // 1st violation: 30 seconds
  120, // 2nd violation: 2 minutes (requires CAPTCHA)
  600, // 3rd+ violation: 10 minutes (requires CAPTCHA)
];

/**
 * Checks whether a user is allowed to post a comment, enforcing rate limits,
 * cooldowns, and CAPTCHA requirements.
 */
export async function checkCommentRateLimit(
  userId: string,
  captchaVerified = false
): Promise<RateLimitCheckResult> {
  const db = await getDatabase();
  const now = new Date();
  const nowMs = now.getTime();

  const record = await db.collection<RateLimitDocument>("rateLimits").findOne({
    userId,
    action: "comment",
  });

  // 1. Check if user is currently under a cooldown block
  if (record?.blockedUntil) {
    const blockedMs = new Date(record.blockedUntil).getTime();
    if (blockedMs > nowMs) {
      const remainingSeconds = Math.ceil((blockedMs - nowMs) / 1000);
      return {
        allowed: false,
        reason: `Posting limit reached. Please wait ${remainingSeconds} second${
          remainingSeconds === 1 ? "" : "s"
        } before commenting again.`,
        retryAfterSeconds: remainingSeconds,
        requiresCaptcha: Boolean(record.requiresCaptcha),
        violationCount: record.violationCount || 1,
      };
    }
  }

  // 2. Check if user requires CAPTCHA verification
  if (record?.requiresCaptcha && !captchaVerified) {
    return {
      allowed: false,
      reason: "Suspicious activity detected. Please complete security verification to post.",
      requiresCaptcha: true,
      violationCount: record.violationCount || 1,
    };
  }

  const timestamps = (record?.timestamps || []).map((t) => new Date(t).getTime());
  const recentTimestamps = timestamps.filter((t) => nowMs - t < WINDOW_MS);

  // 3. Burst Guard: check minimum gap since last comment
  if (timestamps.length > 0) {
    const lastTime = timestamps[timestamps.length - 1];
    const diffSeconds = (nowMs - lastTime) / 1000;
    if (diffSeconds < MIN_GAP_SECONDS) {
      const waitTime = Math.ceil(MIN_GAP_SECONDS - diffSeconds);
      return {
        allowed: false,
        reason: `Please slow down. Wait ${waitTime} second${
          waitTime === 1 ? "" : "s"
        } between comments.`,
        retryAfterSeconds: waitTime,
        requiresCaptcha: false,
      };
    }
  }

  // 4. Frequency Limit: max comments per 60 seconds
  if (recentTimestamps.length >= MAX_COMMENTS_PER_MINUTE) {
    const currentViolations = (record?.violationCount || 0) + 1;
    const cooldownIdx = Math.min(
      currentViolations - 1,
      PROGRESSIVE_COOLDOWNS.length - 1
    );
    const cooldownSeconds = PROGRESSIVE_COOLDOWNS[cooldownIdx];
    const blockedUntil = new Date(nowMs + cooldownSeconds * 1000);
    const requiresCaptcha = currentViolations >= 2;

    await db.collection("rateLimits").updateOne(
      { userId, action: "comment" },
      {
        $set: {
          blockedUntil,
          requiresCaptcha,
          violationCount: currentViolations,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    return {
      allowed: false,
      reason: `Posting limit exceeded. You have posted too rapidly. Please wait ${cooldownSeconds} seconds.`,
      retryAfterSeconds: cooldownSeconds,
      requiresCaptcha,
      violationCount: currentViolations,
    };
  }

  return { allowed: true };
}

/**
 * Records a successful comment posting timestamp and updates the user's rate record.
 */
export async function recordCommentPost(
  userId: string,
  captchaCleared = false
): Promise<void> {
  const db = await getDatabase();
  const now = new Date();

  const record = await db.collection<RateLimitDocument>("rateLimits").findOne({
    userId,
    action: "comment",
  });
  const existing = record?.timestamps || [];
  const updatedTimestamps = [...existing.slice(-14), now];

  await db.collection<RateLimitDocument>("rateLimits").updateOne(
    { userId, action: "comment" },
    {
      $set: {
        timestamps: updatedTimestamps,
        updatedAt: now,
        blockedUntil: null,
        ...(captchaCleared ? { requiresCaptcha: false } : {}),
      },
    },
    { upsert: true }
  );
}

/**
 * Checks for duplicate comments posted by the same user on the same video within a time window.
 */
export async function checkDuplicateComment(
  userId: string,
  videoId: string,
  text: string
): Promise<{ isDuplicate: boolean; reason?: string }> {
  const db = await getDatabase();
  const trimmed = text.trim().toLowerCase();
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

  // Look for any identical recent comment on this video by this user
  const recentComment = await db.collection<CommentDocument>("comments").findOne({
    userId,
    videoId,
    createdAt: { $gte: tenMinutesAgo },
    isDeleted: { $ne: true },
  });

  if (recentComment && recentComment.text.trim().toLowerCase() === trimmed) {
    return {
      isDuplicate: true,
      reason:
        "Duplicate comment detected. You have already posted this exact comment recently.",
    };
  }

  return { isDuplicate: false };
}

