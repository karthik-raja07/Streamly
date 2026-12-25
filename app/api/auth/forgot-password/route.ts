import { NextResponse } from "next/server";
import { ensureDatabaseIndexes } from "@/lib/database";
import { adminAuth } from "@/lib/firebase-admin";
import { sendPasswordResetEmailCustom } from "@/lib/email";

export const runtime = "nodejs";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * POST /api/auth/forgot-password
 *
 * Generates a genuine Firebase password reset link and delivers it using
 * the centralized Streamly email service without leaking account existence.
 */
export async function POST(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const body = await request.json().catch(() => ({}));
    const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

    if (!rawEmail || !EMAIL_REGEX.test(rawEmail)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 }
      );
    }

    let userRecord;
    try {
      userRecord = await adminAuth.getUserByEmail(rawEmail);
    } catch {
      // Do not expose whether an email is registered
      return NextResponse.json({
        success: true,
        message:
          "If an account exists for that email address, a password reset link has been sent.",
      });
    }

    const appUrl =
      process.env.STREAMLY_APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : "http://localhost:3000");

    const resetLink = await adminAuth.generatePasswordResetLink(rawEmail, {
      url: appUrl,
    });

    const sendRes = await sendPasswordResetEmailCustom({
      userId: userRecord.uid,
      recipientEmail: rawEmail,
      recipientName: userRecord.displayName,
      resetLink,
    });

    if (!sendRes.success) {
      return NextResponse.json(
        {
          success: false,
          error:
            sendRes.error ||
            "Could not deliver password reset email. Please try again later.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      messageId: sendRes.messageId,
      message:
        "If an account exists for that email address, a password reset link has been sent.",
    });
  } catch (error) {
    console.error("[Forgot Password API] Error:", error);
    return NextResponse.json(
      { error: "Failed to process password reset request." },
      { status: 500 }
    );
  }
}
