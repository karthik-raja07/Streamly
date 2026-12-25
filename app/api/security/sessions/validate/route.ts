import { NextResponse } from "next/server";
import { ensureDatabaseIndexes } from "@/lib/database";
import { verifyUserSession } from "@/lib/verify-user";

export const runtime = "nodejs";

/**
 * GET /api/security/sessions/validate
 *
 * Lightweight server-side validation endpoint used by the client session guard
 * to confirm whether the active browser session is verified, needs email verification,
 * needs OTP, or was revoked.
 */
export async function GET(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const result = await verifyUserSession(request);

    if (!result.valid) {
      if (result.error === "ADMIN_CONFIG_ERROR") {
        return NextResponse.json(
          {
            valid: false,
            revoked: false,
            emailVerificationRequired: false,
            otpRequired: false,
            code: "ADMIN_CONFIG_ERROR",
            error: "Authentication service is temporarily unavailable.",
          },
          { status: 500 }
        );
      }

      const isRevoked = result.error === "SESSION_REVOKED";
      const isEmailVerificationRequired =
        result.error === "EMAIL_VERIFICATION_REQUIRED";
      const isOtpRequired = result.error === "OTP_REQUIRED";

      const headers: Record<string, string> = {};
      if (isRevoked) headers["x-session-revoked"] = "true";
      if (isEmailVerificationRequired) {
        headers["x-email-verification-required"] = "true";
      }
      if (isOtpRequired) headers["x-otp-required"] = "true";

      return NextResponse.json(
        {
          valid: false,
          revoked: isRevoked,
          emailVerificationRequired: isEmailVerificationRequired,
          otpRequired: isOtpRequired,
          code: result.error,
          error: isRevoked
            ? "Your session has been revoked from another device. Please sign in again."
            : isEmailVerificationRequired
              ? "Please verify your email address before accessing your account."
              : isOtpRequired
                ? "OTP verification is required to activate this session."
                : "Authentication required.",
        },
        {
          status: 401,
          headers: Object.keys(headers).length > 0 ? headers : undefined,
        }
      );
    }

    return NextResponse.json({
      valid: true,
      revoked: false,
      emailVerificationRequired: false,
      otpRequired: false,
      uid: result.uid,
      sessionId: result.sessionId,
    });
  } catch (error) {
    console.error("[Validate Session API] Error:", error);
    return NextResponse.json(
      { error: "Failed to validate session." },
      { status: 500 }
    );
  }
}
