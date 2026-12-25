import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyAuthUser, verifyUserSession } from "@/lib/verify-user";
import type { UserSessionDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * POST /api/security/sessions/revoke
 *
 * Securely revokes an active session for the authenticated user.
 * Rejects requests attempting to revoke another user's session.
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
    const { sessionId, reason = "Manually revoked by user" } = body as {
      sessionId?: string;
      reason?: string;
    };

    if (!sessionId || typeof sessionId !== "string") {
      return NextResponse.json(
        { error: "Session ID is required." },
        { status: 400 }
      );
    }

    const db = await getDatabase();

    // Verify session exists and belongs to this user
    const existing = await db
      .collection<UserSessionDocument>("userSessions")
      .findOne({ sessionId, userId: authUser.uid });

    if (!existing) {
      return NextResponse.json(
        { error: "Session not found or does not belong to your account." },
        { status: 404 }
      );
    }

    // Mark as inactive and revoked
    await db.collection<UserSessionDocument>("userSessions").updateOne(
      { sessionId, userId: authUser.uid },
      {
        $set: {
          isActive: false,
          revokedAt: new Date(),
          revokedReason: reason,
        },
      }
    );

    return NextResponse.json({
      success: true,
      revokedSessionId: sessionId,
      message: "Session successfully revoked. Future requests from this session will be blocked.",
    });
  } catch (error) {
    console.error("[Revoke Session API] Error:", error);
    return NextResponse.json(
      { error: "Failed to revoke session." },
      { status: 500 }
    );
  }
}
