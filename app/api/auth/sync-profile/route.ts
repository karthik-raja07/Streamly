import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import {
  getVerifiedFirebaseUser,
  verifyFirebaseTokenAllowPendingOtp,
} from "@/lib/verify-user";
import { sendWelcomeEmail } from "@/lib/email";
import type { UserProfileDocument } from "@/lib/models";

export const runtime = "nodejs";

function sanitizeNamePart(val: unknown): string {
  if (typeof val !== "string") return "";
  return val.trim().replace(/\s+/g, " ").slice(0, 60);
}

/**
 * POST /api/auth/sync-profile
 *
 * Synchronizes a verified Firebase user's profile (firstName, lastName, displayName, email)
 * into MongoDB `users` collection without storing plaintext passwords or overwriting
 * existing user data on Google Sign-In.
 *
 * For genuinely new users:
 * - Sends a single idempotent Welcome Email via the centralized email service.
 * - For unverified Email/Password signups, generates a Firebase email verification link
 *   and sends it via the centralized email service.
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

    const body = await request.json().catch(() => ({}));
    const {
      firstName: rawFirst,
      lastName: rawLast,
      authProvider = "password",
      isSignup = false,
    } = body as {
      firstName?: string;
      lastName?: string;
      authProvider?: "password" | "google.com";
      isSignup?: boolean;
    };

    const verifiedUser = await getVerifiedFirebaseUser(authUser.uid);
    const email = (verifiedUser?.email || authUser.email || "").trim().toLowerCase();
    if (!email) {
      return NextResponse.json(
        { error: "Verified email address is required." },
        { status: 400 }
      );
    }

    const emailVerified = Boolean(verifiedUser?.emailVerified);

    let firstName = sanitizeNamePart(rawFirst);
    let lastName = sanitizeNamePart(rawLast);

    // Derive from Firebase displayName if not explicitly provided (e.g., Google Sign-In)
    const fallbackName = verifiedUser?.name || authUser.name;
    if (!firstName && fallbackName) {
      const parts = fallbackName.trim().split(/\s+/);
      firstName = sanitizeNamePart(parts[0] || "");
      if (!lastName && parts.length > 1) {
        lastName = sanitizeNamePart(parts.slice(1).join(" "));
      }
    }

    if (isSignup && (!firstName || !lastName)) {
      return NextResponse.json(
        { error: "First name and last name are required." },
        { status: 400 }
      );
    }

    const displayName =
      [firstName, lastName].filter(Boolean).join(" ").trim() ||
      fallbackName ||
      email.split("@")[0];

    const db = await getDatabase();
    const usersCol = db.collection<UserProfileDocument>("users");
    const now = new Date();

    const existing = await usersCol.findOne({ uid: authUser.uid });
    const isNewUser = !existing;

    if (!existing) {
      await usersCol.updateOne(
        { uid: authUser.uid },
        {
          $setOnInsert: {
            uid: authUser.uid,
            email,
            firstName: firstName || displayName,
            lastName: lastName || "",
            displayName,
            photoURL: verifiedUser?.picture || authUser.picture || null,
            authProvider: authProvider === "google.com" ? "google.com" : "password",
            emailVerified,
            welcomeEmailSent: false,
            lastVerificationSentAt: null,
            createdAt: now,
          },
          $set: {
            updatedAt: now,
            lastLoginAt: now,
          },
        },
        { upsert: true }
      );
    } else {
      // Never overwrite existing user profile info on subsequent Google/Password logins
      const updates: Partial<UserProfileDocument> = {
        updatedAt: now,
        lastLoginAt: now,
        emailVerified,
      };
      if (!existing.photoURL && (verifiedUser?.picture || authUser.picture)) {
        updates.photoURL = verifiedUser?.picture || authUser.picture;
      }
      if (isSignup && firstName && !existing.firstName) {
        updates.firstName = firstName;
        updates.lastName = lastName;
        updates.displayName = displayName;
      }
      if (existing.authProvider && existing.authProvider !== authProvider) {
        updates.authProvider = "multiple";
      }

      await usersCol.updateOne({ uid: authUser.uid }, { $set: updates });
    }

    let welcomeEmailResult: { success: boolean; error?: string } | null = null;

    // Send Welcome Email once for genuinely new accounts
    const latestProfile = await usersCol.findOne({ uid: authUser.uid });
    if (isNewUser || (latestProfile && !latestProfile.welcomeEmailSent)) {
      welcomeEmailResult = await sendWelcomeEmail({
        userId: authUser.uid,
        recipientEmail: email,
        recipientName: displayName,
        authProvider: authProvider === "google.com" ? "google.com" : "password",
      });

      if (welcomeEmailResult.success) {
        await usersCol.updateOne(
          { uid: authUser.uid },
          { $set: { welcomeEmailSent: true } }
        );
      }
    }

    // Note: Firebase's native sendEmailVerification(user) handles Email/Password verification
    // over HTTPS port 443 without duplicate verification emails.
    if (!emailVerified && (isSignup || isNewUser)) {
      await usersCol.updateOne(
        { uid: authUser.uid },
        { $set: { lastVerificationSentAt: new Date() } }
      );
    }

    const profile = await usersCol.findOne(
      { uid: authUser.uid },
      { projection: { _id: 0 } }
    );

    return NextResponse.json({
      success: true,
      isNewUser,
      emailVerified,
      welcomeEmailResult,
      profile,
    });
  } catch (error) {
    console.error("[Sync Profile API] Error:", error);
    return NextResponse.json(
      { error: "Failed to synchronize user profile." },
      { status: 500 }
    );
  }
}
