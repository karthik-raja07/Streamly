import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyAuthUser, verifyUserSession } from "@/lib/verify-user";
import type { UserSessionDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * POST /api/security/sessions/revoke-others
 *
 * Securely signs out all other active sessions for the authenticated user,
 * keeping only the current session active.
 */
export async function POST(request: Request) {
  try {
    await ensureDatabaseIndexes();

    const sessionCheck = await verifyUserSession(request);
    if (sessionCheck.error === "SESSION_REVOKED") {
      return NextResponse.json(
        { error: "Session has been revoked.", code: "SESSION_REVOKED" },
        { status: 401, headers: { "x-session-revoked": "true" } }
      );
    }

    const authUser = await verifyAuthUser(request);

    if (!authUser) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const currentSessionId =
      body.currentSessionId ||
      request.headers.get("x-session-id") ||
      request.headers.get("x-streamly-session-id");

    if (!currentSessionId || typeof currentSessionId !== "string") {
      return NextResponse.json(
        { error: "Current session ID is required to preserve your current login." },
        { status: 400 }
      );
    }

    const db = await getDatabase();
    const now = new Date();

    const updateResult = await db
      .collection<UserSessionDocument>("userSessions")
      .updateMany(
        {
          userId: authUser.uid,
          sessionId: { $ne: currentSessionId },
          isActive: true,
        },
        {
          $set: {
            isActive: false,
            revokedAt: now,
            revokedReason: "Signed out of all other sessions",
          },
        }
      );

    return NextResponse.json({
      success: true,
      revokedCount: updateResult.modifiedCount,
      preservedSessionId: currentSessionId,
      message: `Successfully revoked ${updateResult.modifiedCount} other active session(s).`,
    });
  } catch (error) {
    console.error("[Revoke Others API] Error:", error);
    return NextResponse.json(
      { error: "Failed to revoke other sessions." },
      { status: 500 }
    );
  }
}
