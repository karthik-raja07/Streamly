import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  getVerifiedFirebaseUser,
  verifyFirebaseTokenAllowPendingOtp,
} from "@/lib/verify-user";
import { maskEmailAddress } from "@/lib/otp-security";
import type { UserProfileDocument } from "@/lib/models";

export const runtime = "nodejs";

const VERIFY_RESEND_COOLDOWN_MS = 60 * 1000;

/**
 * GET /api/auth/verification/status
 *
 * Checks authoritative email verification status from Firebase Admin on the server,
 * updates MongoDB `users.emailVerified`, and returns cooldown metadata.
 */
export async function GET(request: Request) {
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
    const emailVerified = Boolean(verifiedUser?.emailVerified);
    const email = verifiedUser?.email || authUser.email || "";

    const db = await getDatabase();
    const usersCol = db.collection<UserProfileDocument>("users");

    await usersCol.updateOne(
      { uid: authUser.uid },
      { $set: { emailVerified, updatedAt: new Date() } }
    );

    const profile = await usersCol.findOne({ uid: authUser.uid });
    const lastSentMs = profile?.lastVerificationSentAt
      ? new Date(profile.lastVerificationSentAt).getTime()
      : 0;
    const cooldownSeconds = lastSentMs
      ? Math.max(0, Math.ceil((lastSentMs + VERIFY_RESEND_COOLDOWN_MS - Date.now()) / 1000))
      : 0;

    return NextResponse.json({
      emailVerified,
      maskedEmail: email ? maskEmailAddress(email) : null,
      cooldownSeconds,
    });
  } catch (error) {
    console.error("[Verification Status API] Error:", error);
    return NextResponse.json(
      { error: "Failed to check email verification status." },
      { status: 500 }
    );
  }
}
