import "server-only";
import crypto from "crypto";
import type { Db } from "mongodb";
import { sendSecurityOtpEmail } from "./email";
import {
  formatBrowserDisplay,
  formatDeviceDisplay,
  formatIpDisplay,
  formatISTDateTime,
  formatLocationDisplay,
  formatOsDisplay,
} from "./client-info";
import type {
  LoginBrowserDetails,
  LoginDeviceDetails,
  LoginLocation,
  LoginOsDetails,
  OtpActivityEventType,
  OtpActivityLogDocument,
  OtpChallengeDocument,
  TrustedDeviceDocument,
  UserSessionDocument,
} from "./models";

export const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_SEND_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OTP_SEND_RATE_LIMIT_MAX = 6;
export const OTP_VERIFY_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OTP_VERIFY_RATE_LIMIT_MAX = 15;

export function getTrustedDeviceDays(): number {
  const raw = Number(process.env.TRUSTED_DEVICE_DAYS || "30");
  if (!Number.isFinite(raw) || raw < 1 || raw > 365) {
    return 30;
  }
  return Math.floor(raw);
}

function getServerHmacSecret(): string {
  return (
    process.env.OTP_HMAC_SECRET ||
    process.env.RAZORPAY_KEY_SECRET ||
    process.env.MONGODB_URI ||
    "streamly-fallback-server-hmac-key"
  );
}

export function hashDeviceToken(userId: string, deviceId: string): string {
  return crypto
    .createHmac("sha256", getServerHmacSecret())
    .update(`device:${userId}:${deviceId.trim()}`)
    .digest("hex");
}

export function hashOtpCode(
  userId: string,
  challengeId: string,
  otpCode: string
): string {
  return crypto
    .createHmac("sha256", getServerHmacSecret())
    .update(`otp:${userId}:${challengeId}:${otpCode.trim()}`)
    .digest("hex");
}

export function verifyOtpHash(
  userId: string,
  challengeId: string,
  otpCode: string,
  storedHash: string
): boolean {
  const candidate = hashOtpCode(userId, challengeId, otpCode);
  const bufA = Buffer.from(candidate, "hex");
  const bufB = Buffer.from(storedHash, "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function maskEmailAddress(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return email;
  if (local.length <= 2) return `${local[0] || "*"}***@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

export async function recordOtpActivity(
  db: Db,
  params: {
    userId: string;
    sessionId: string;
    challengeId?: string | null;
    eventType: OtpActivityEventType;
    status: "success" | "failed" | "expired";
    details: string;
    ipAddress: string;
    browser: LoginBrowserDetails;
    os: LoginOsDetails;
    device: LoginDeviceDetails;
    location: LoginLocation;
  }
): Promise<void> {
  try {
    const doc: Omit<OtpActivityLogDocument, "_id"> = {
      userId: params.userId,
      sessionId: params.sessionId,
      challengeId: params.challengeId || null,
      eventType: params.eventType,
      status: params.status,
      details: params.details,
      ipAddress: params.ipAddress,
      browser: params.browser,
      os: params.os,
      device: params.device,
      location: params.location,
      createdAt: new Date(),
    };
    await db.collection<OtpActivityLogDocument>("otpActivityLogs").insertOne(doc);
  } catch (err) {
    console.warn("[OTP Activity] Failed to write activity log:", (err as Error).message);
  }
}

function hasLocationChangedSignificantly(
  prevLoc?: LoginLocation | null,
  currLoc?: LoginLocation | null
): boolean {
  const prevFormatted = formatLocationDisplay(prevLoc);
  const currFormatted = formatLocationDisplay(currLoc);

  if (prevFormatted === "Location unavailable" && currFormatted === "Location unavailable") {
    return false;
  }
  if (prevFormatted !== currFormatted) {
    return true;
  }
  return false;
}

/**
 * Evaluates whether the current login comes from a valid, non-expired trusted device
 * with consistent browser, OS, device type, public IP, and location.
 * Never trusts a device merely because its IP matches.
 */
export async function checkTrustedDeviceForLogin(params: {
  db: Db;
  userId: string;
  deviceId?: string | null;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  ipAddress: string;
  location: LoginLocation;
}): Promise<{
  trusted: boolean;
  trustedDeviceId?: string;
  reason?: string;
}> {
  const { db, userId, deviceId, browser, os, device, ipAddress, location } = params;
  const now = new Date();

  if (!deviceId || typeof deviceId !== "string" || deviceId.trim().length < 6) {
    return { trusted: false, reason: "Unrecognized device identifier" };
  }

  const deviceTokenHash = hashDeviceToken(userId, deviceId);
  const trustedDoc = await db
    .collection<TrustedDeviceDocument>("trustedDevices")
    .findOne({
      userId,
      deviceTokenHash,
      isActive: true,
    });

  if (!trustedDoc) {
    return { trusted: false, reason: "New or untrusted device" };
  }

  if (new Date(trustedDoc.expiresAt).getTime() <= now.getTime()) {
    // Auto-deactivate expired trust record
    await db.collection<TrustedDeviceDocument>("trustedDevices").updateOne(
      { _id: trustedDoc._id },
      { $set: { isActive: false, revokedAt: now } }
    );
    return { trusted: false, reason: "Device trust period expired" };
  }

  if (trustedDoc.browser?.name !== browser.name) {
    return { trusted: false, reason: "New or unrecognized browser" };
  }

  if (trustedDoc.os?.name !== os.name) {
    return { trusted: false, reason: "New operating system detected" };
  }

  if (trustedDoc.device?.type !== device.type) {
    return { trusted: false, reason: "New device type detected" };
  }

  if (trustedDoc.lastIpAddress !== ipAddress) {
    return { trusted: false, reason: "New public IP address detected" };
  }

  if (hasLocationChangedSignificantly(trustedDoc.lastLocation, location)) {
    return { trusted: false, reason: "Login location changed significantly" };
  }

  // All checks passed: touch lastUsedAt
  await db.collection<TrustedDeviceDocument>("trustedDevices").updateOne(
    { _id: trustedDoc._id },
    { $set: { lastUsedAt: now } }
  );

  return {
    trusted: true,
    trustedDeviceId: trustedDoc._id?.toString(),
  };
}

export interface IssueOtpResult {
  success: boolean;
  challengeId?: string;
  expiresAt?: string;
  resendAvailableAt?: string;
  maskedEmail?: string;
  attemptsRemaining?: number;
  cooldownSeconds?: number;
  emailDeliveryFailed?: boolean;
  error?: string;
}

/**
 * Generates and emails a 6-digit OTP challenge for a pending session.
 * Enforces 60s resend cooldown, rate limiting, and supersedes prior pending OTPs.
 */
export async function issueOtpChallenge(params: {
  db: Db;
  userId: string;
  sessionId: string;
  email: string;
  name?: string | null;
  ipAddress: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  location: LoginLocation;
  forceNew?: boolean;
}): Promise<IssueOtpResult> {
  const {
    db,
    userId,
    sessionId,
    email,
    name,
    ipAddress,
    browser,
    os,
    device,
    location,
    forceNew = false,
  } = params;
  const now = new Date();
  const challengesCol = db.collection<OtpChallengeDocument>("otpChallenges");

  // 1. If not forcing a resend, check if a valid non-expired pending challenge already exists
  // (e.g. user refreshed browser during verification)
  if (!forceNew) {
    const existingPending = await challengesCol.findOne(
      {
        userId,
        sessionId,
        status: "pending",
        expiresAt: { $gt: now },
      },
      { sort: { createdAt: -1 } }
    );

    if (existingPending && existingPending.attempts < existingPending.maxAttempts) {
      return {
        success: true,
        challengeId: existingPending.challengeId,
        expiresAt: existingPending.expiresAt.toISOString(),
        resendAvailableAt: existingPending.resendAvailableAt.toISOString(),
        maskedEmail: maskEmailAddress(existingPending.email),
        attemptsRemaining: existingPending.maxAttempts - existingPending.attempts,
      };
    }
  }

  // 2. Enforce 60-second resend cooldown on latest challenge for this session
  const latestForSession = await challengesCol.findOne(
    { userId, sessionId, status: { $in: ["pending", "expired", "exhausted"] } },
    { sort: { createdAt: -1 } }
  );

  if (
    latestForSession &&
    latestForSession.status === "pending" &&
    latestForSession.resendAvailableAt.getTime() > now.getTime()
  ) {
    const cooldownSeconds = Math.ceil(
      (latestForSession.resendAvailableAt.getTime() - now.getTime()) / 1000
    );
    return {
      success: false,
      challengeId: latestForSession.challengeId,
      expiresAt: latestForSession.expiresAt.toISOString(),
      resendAvailableAt: latestForSession.resendAvailableAt.toISOString(),
      maskedEmail: maskEmailAddress(latestForSession.email),
      attemptsRemaining: Math.max(
        0,
        latestForSession.maxAttempts - latestForSession.attempts
      ),
      cooldownSeconds,
      error: `Please wait ${cooldownSeconds}s before requesting another verification code.`,
    };
  }

  // 3. Rate limit OTP generation per user (max 6 sends in 15 minutes)
  const windowStart = new Date(now.getTime() - OTP_SEND_RATE_LIMIT_WINDOW_MS);
  const recentSendCount = await challengesCol.countDocuments({
    userId,
    createdAt: { $gte: windowStart },
    status: { $ne: "failed_delivery" },
  });

  if (recentSendCount >= OTP_SEND_RATE_LIMIT_MAX) {
    return {
      success: false,
      error: "Too many OTP requests. Please wait a few minutes before trying again.",
    };
  }

  // 4. Invalidate any previous pending challenges for this session
  await challengesCol.updateMany(
    { userId, sessionId, status: "pending" },
    { $set: { status: "superseded" } }
  );

  // 5. Generate cryptographically secure 6-digit OTP & hash it
  const otpCode = crypto.randomInt(100000, 1000000).toString();
  const challengeId = `otp_${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
  const otpHash = hashOtpCode(userId, challengeId, otpCode);
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_MS);
  const resendAvailableAt = new Date(now.getTime() + OTP_RESEND_COOLDOWN_MS);

  // 6. Send OTP email BEFORE marking challenge active; never fake delivery success
  let emailResult: { success: boolean; messageId?: string; error?: string };
  try {
    emailResult = await sendSecurityOtpEmail({
      recipientEmail: email,
      recipientName: name,
      otpCode,
      expiresMinutes: 5,
      deviceSummary: `${formatBrowserDisplay(browser)} on ${formatOsDisplay(os)} (${formatDeviceDisplay(device)})`,
      locationSummary: formatLocationDisplay(location),
      ipSummary: formatIpDisplay(ipAddress),
      timestampIst: formatISTDateTime(now),
    });
  } catch (err) {
    emailResult = {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Unexpected error while sending verification email.",
    };
  }

  if (!emailResult.success) {
    console.error(
      "[OTP] Email delivery failed:",
      emailResult.error || "Unknown email provider error"
    );
    await challengesCol.insertOne({
      challengeId,
      userId,
      sessionId,
      email,
      otpHash,
      expiresAt,
      resendAvailableAt: now,
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      status: "failed_delivery",
      ipAddress,
      browser,
      os,
      device,
      location,
      createdAt: now,
    });

    await recordOtpActivity(db, {
      userId,
      sessionId,
      challengeId,
      eventType: "otp_delivery_failed",
      status: "failed",
      details: `Failed to send verification code to ${maskEmailAddress(email)}`,
      ipAddress,
      browser,
      os,
      device,
      location,
    });

    return {
      success: false,
      emailDeliveryFailed: true,
      error:
        emailResult.error ||
        "Could not deliver verification email. Please check your connection and retry.",
    };
  }

  // 7. Persist active pending OTP challenge
  await challengesCol.insertOne({
    challengeId,
    userId,
    sessionId,
    email,
    otpHash,
    expiresAt,
    resendAvailableAt,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    status: "pending",
    ipAddress,
    browser,
    os,
    device,
    location,
    createdAt: now,
  });

  await recordOtpActivity(db, {
    userId,
    sessionId,
    challengeId,
    eventType: "otp_sent",
    status: "success",
    details: `Verification code sent to ${maskEmailAddress(email)}`,
    ipAddress,
    browser,
    os,
    device,
    location,
  });

  return {
    success: true,
    challengeId,
    expiresAt: expiresAt.toISOString(),
    resendAvailableAt: resendAvailableAt.toISOString(),
    maskedEmail: maskEmailAddress(email),
    attemptsRemaining: OTP_MAX_ATTEMPTS,
  };
}

export interface VerifyOtpResult {
  success: boolean;
  verified?: boolean;
  trusted?: boolean;
  trustedDeviceId?: string;
  attemptsRemaining?: number;
  code?: "EXPIRED" | "EXHAUSTED" | "INVALID_OTP" | "NO_CHALLENGE" | "RATE_LIMITED";
  error?: string;
}

/**
 * Verifies a 6-digit OTP against the active pending challenge for the session,
 * activates the session on success, and optionally registers the device as trusted.
 */
export async function verifyOtpChallenge(params: {
  db: Db;
  userId: string;
  sessionId: string;
  otp: string;
  trustDevice: boolean;
  deviceId?: string | null;
  ipAddress: string;
  browser: LoginBrowserDetails;
  os: LoginOsDetails;
  device: LoginDeviceDetails;
  location: LoginLocation;
}): Promise<VerifyOtpResult> {
  const {
    db,
    userId,
    sessionId,
    otp,
    trustDevice,
    deviceId,
    ipAddress,
    browser,
    os,
    device,
    location,
  } = params;

  const cleanOtp = (otp || "").trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return {
      success: false,
      code: "INVALID_OTP",
      error: "Please enter a valid 6-digit numeric verification code.",
    };
  }

  const now = new Date();
  const challengesCol = db.collection<OtpChallengeDocument>("otpChallenges");

  // Rate limit verification attempts across recent challenges
  const recentWindowStart = new Date(now.getTime() - OTP_VERIFY_RATE_LIMIT_WINDOW_MS);
  const recentFailures = await db.collection<OtpActivityLogDocument>("otpActivityLogs").countDocuments({
    userId,
    eventType: { $in: ["otp_failed", "otp_exhausted"] },
    createdAt: { $gte: recentWindowStart },
  });

  if (recentFailures >= OTP_VERIFY_RATE_LIMIT_MAX) {
    return {
      success: false,
      code: "RATE_LIMITED",
      error: "Too many incorrect verification attempts. Please wait 15 minutes before trying again.",
    };
  }

  const challenge = await challengesCol.findOne(
    { userId, sessionId, status: "pending" },
    { sort: { createdAt: -1 } }
  );

  if (!challenge) {
    return {
      success: false,
      code: "NO_CHALLENGE",
      error: "No active verification code found. Please request a new code.",
    };
  }

  if (now.getTime() > new Date(challenge.expiresAt).getTime()) {
    await challengesCol.updateOne(
      { _id: challenge._id, status: "pending" },
      { $set: { status: "expired" } }
    );
    await recordOtpActivity(db, {
      userId,
      sessionId,
      challengeId: challenge.challengeId,
      eventType: "otp_expired",
      status: "expired",
      details: "Verification code expired before completion",
      ipAddress,
      browser,
      os,
      device,
      location,
    });
    return {
      success: false,
      code: "EXPIRED",
      error: "Your verification code has expired. Please request a new code.",
    };
  }

  if (challenge.attempts >= challenge.maxAttempts) {
    await challengesCol.updateOne(
      { _id: challenge._id, status: "pending" },
      { $set: { status: "exhausted" } }
    );
    await db.collection<UserSessionDocument>("userSessions").updateOne(
      { sessionId, userId },
      { $set: { verificationStatus: "blocked" } }
    );
    await recordOtpActivity(db, {
      userId,
      sessionId,
      challengeId: challenge.challengeId,
      eventType: "otp_exhausted",
      status: "failed",
      details: "Maximum OTP verification attempts exceeded",
      ipAddress,
      browser,
      os,
      device,
      location,
    });
    return {
      success: false,
      code: "EXHAUSTED",
      attemptsRemaining: 0,
      error: "Maximum incorrect attempts reached. Please restart verification to get a new code.",
    };
  }

  const isMatch = verifyOtpHash(userId, challenge.challengeId, cleanOtp, challenge.otpHash);

  if (!isMatch) {
    const updated = await challengesCol.findOneAndUpdate(
      { _id: challenge._id, status: "pending" },
      { $inc: { attempts: 1 } },
      { returnDocument: "after" }
    );

    const newAttempts = updated?.attempts ?? challenge.attempts + 1;
    const remaining = Math.max(0, challenge.maxAttempts - newAttempts);

    if (remaining === 0) {
      await challengesCol.updateOne(
        { _id: challenge._id },
        { $set: { status: "exhausted" } }
      );
      await db.collection<UserSessionDocument>("userSessions").updateOne(
        { sessionId, userId },
        { $set: { verificationStatus: "blocked" } }
      );
      await recordOtpActivity(db, {
        userId,
        sessionId,
        challengeId: challenge.challengeId,
        eventType: "otp_exhausted",
        status: "failed",
        details: "Maximum OTP attempts exceeded (5/5 incorrect)",
        ipAddress,
        browser,
        os,
        device,
        location,
      });
      return {
        success: false,
        code: "EXHAUSTED",
        attemptsRemaining: 0,
        error: "Incorrect code. Maximum attempts exceeded — please request a new verification code.",
      };
    }

    await recordOtpActivity(db, {
      userId,
      sessionId,
      challengeId: challenge.challengeId,
      eventType: "otp_failed",
      status: "failed",
      details: `Incorrect OTP entered (${remaining} attempt${remaining === 1 ? "" : "s"} remaining)`,
      ipAddress,
      browser,
      os,
      device,
      location,
    });

    return {
      success: false,
      code: "INVALID_OTP",
      attemptsRemaining: remaining,
      error: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
    };
  }

  // Atomically mark challenge as verified to prevent OTP reuse
  const claimResult = await challengesCol.updateOne(
    { _id: challenge._id, status: "pending" },
    { $set: { status: "verified", verifiedAt: now } }
  );

  if (claimResult.modifiedCount === 0) {
    return {
      success: false,
      code: "NO_CHALLENGE",
      error: "This verification code has already been used. Please request a new code.",
    };
  }

  let trustedDeviceId: string | undefined;

  if (trustDevice && deviceId && deviceId.trim().length >= 6) {
    const trustDays = getTrustedDeviceDays();
    const expiresAt = new Date(now.getTime() + trustDays * 24 * 60 * 60 * 1000);
    const deviceTokenHash = hashDeviceToken(userId, deviceId);
    const deviceName = `${formatBrowserDisplay(browser)} on ${formatOsDisplay(os)}`;

    const upsertRes = await db.collection<TrustedDeviceDocument>("trustedDevices").findOneAndUpdate(
      { userId, deviceTokenHash },
      {
        $set: {
          deviceName,
          browser,
          os,
          device,
          lastIpAddress: ipAddress,
          lastLocation: location,
          trustedAt: now,
          lastUsedAt: now,
          expiresAt,
          isActive: true,
          revokedAt: null,
        },
        $setOnInsert: {
          userId,
          deviceTokenHash,
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    trustedDeviceId = upsertRes?._id?.toString();

    await recordOtpActivity(db, {
      userId,
      sessionId,
      challengeId: challenge.challengeId,
      eventType: "device_trusted",
      status: "success",
      details: `Trusted device "${deviceName}" for ${trustDays} days`,
      ipAddress,
      browser,
      os,
      device,
      location,
    });
  }

  // Activate the user session
  await db.collection<UserSessionDocument>("userSessions").updateOne(
    { sessionId, userId },
    {
      $set: {
        verificationStatus: "verified",
        trustedDeviceId: trustedDeviceId || null,
        lastActiveAt: now,
      },
    }
  );

  await recordOtpActivity(db, {
    userId,
    sessionId,
    challengeId: challenge.challengeId,
    eventType: "otp_verified",
    status: "success",
    details: trustDevice
      ? "OTP verified and device marked as trusted"
      : "OTP verified for current session",
    ipAddress,
    browser,
    os,
    device,
    location,
  });

  return {
    success: true,
    verified: true,
    trusted: Boolean(trustedDeviceId),
    trustedDeviceId,
  };
}
