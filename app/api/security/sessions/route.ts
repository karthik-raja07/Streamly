import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyAuthUser, verifyUserSession } from "@/lib/verify-user";
import type { UserSessionDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * GET /api/security/sessions
 *
 * Retrieves all active sessions for the authenticated user.
 * Identifies the current session via x-session-id header.
 */
export async function GET(request: Request) {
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

    const currentSessionId =
      request.headers.get("x-session-id") ||
      request.headers.get("x-streamly-session-id");

    const db = await getDatabase();

    const rawSessions = await db
      .collection<UserSessionDocument>("userSessions")
      .find({
        userId: authUser.uid,
        isActive: true,
      })
      .sort({ lastActiveAt: -1 })
      .toArray();

    const sessions = rawSessions.map((sess) => ({
      ...sess,
      _id: sess._id?.toString(),
      isCurrent: Boolean(currentSessionId && sess.sessionId === currentSessionId),
    }));

    return NextResponse.json({
      success: true,
      sessions,
      currentSessionId,
    });
  } catch (error) {
    console.error("[Sessions API] GET error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve active sessions." },
      { status: 500 }
    );
  }
}
