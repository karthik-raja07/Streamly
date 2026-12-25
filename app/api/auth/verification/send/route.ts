import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { adminAuth } from "@/lib/firebase-admin";
import {
  getVerifiedFirebaseUser,
  verifyFirebaseTokenAllowPendingOtp,
} from "@/lib/verify-user";
import { sendEmailVerificationEmail } from "@/lib/email";
import type { AuthEmailLogDocument, UserProfileDocument } from "@/lib/models";

export const runtime = "nodejs";

const VERIFY_RESEND_COOLDOWN_MS = 60 * 1000;
const VERIFY_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_RATE_LIMIT_MAX = 5;

/**
 * POST /api/auth/verification/send
 *
 * Generates a Firebase email verification link and sends it via the centralized
 * Streamly email service, enforcing a 60-second cooldown and rate limiting.
 */
export async function POST(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const authUser = await verifyFirebaseTokenAllowPendingOtp(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const verifiedUser = await getVerifiedFirebaseUser(authUser.uid);
    const email = verifiedUser?.email || authUser.email;

    if (!email) {
      return NextResponse.json(
        { error: "No email address associated with this account." },
        { status: 400 }
      );
    }

    if (verifiedUser?.emailVerified) {
      return NextResponse.json({
        success: true,
        alreadyVerified: true,
        message: "Your email address is already verified.",
      });
    }

    const db = await getDatabase();
    const usersCol = db.collection<UserProfileDocument>("users");
    const profile = await usersCol.findOne({ uid: authUser.uid });
    const now = new Date();

    if (profile?.lastVerificationSentAt) {
      const elapsed = now.getTime() - new Date(profile.lastVerificationSentAt).getTime();
      if (elapsed < VERIFY_RESEND_COOLDOWN_MS) {
        const cooldownSeconds = Math.ceil((VERIFY_RESEND_COOLDOWN_MS - elapsed) / 1000);
        return NextResponse.json(
          {
            success: false,
            cooldownSeconds,
            error: `Please wait ${cooldownSeconds}s before requesting another verification email.`,
          },
          { status: 429 }
        );
      }
    }

    const windowStart = new Date(now.getTime() - VERIFY_RATE_LIMIT_WINDOW_MS);
    const recentCount = await db
      .collection<AuthEmailLogDocument>("authEmailLogs")
      .countDocuments({
        userId: authUser.uid,
        emailType: "email_verification",
        status: "accepted_by_provider",
        createdAt: { $gte: windowStart },
      });

    if (recentCount >= VERIFY_RATE_LIMIT_MAX) {
      return NextResponse.json(
        {
          success: false,
          error: "Too many verification email requests. Please wait a few minutes.",
        },
        { status: 429 }
      );
    }

    const appUrl =
      process.env.STREAMLY_APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : "http://localhost:3000");

    const verificationLink = await adminAuth.generateEmailVerificationLink(email, {
      url: appUrl,
    });

    const sendRes = await sendEmailVerificationEmail({
      userId: authUser.uid,
      recipientEmail: email,
      recipientName: verifiedUser?.name || authUser.name,
      verificationLink,
    });

    if (!sendRes.success) {
      return NextResponse.json(
        {
          success: false,
          emailDeliveryFailed: true,
          error: sendRes.error || "Failed to deliver verification email.",
        },
        { status: 502 }
      );
    }

    await usersCol.updateOne(
      { uid: authUser.uid },
      { $set: { lastVerificationSentAt: now, updatedAt: now } }
    );

    return NextResponse.json({
      success: true,
      messageId: sendRes.messageId,
      cooldownSeconds: 60,
      message: "Verification email sent. Please check your inbox or spam folder.",
    });
  } catch (error) {
    console.error("[Send Verification API] Error:", error);
    return NextResponse.json(
      { error: "Failed to send verification email." },
      { status: 500 }
    );
  }
}
