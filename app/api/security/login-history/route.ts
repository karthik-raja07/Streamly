import { NextResponse } from "next/server";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { verifyAuthUser, verifyUserSession } from "@/lib/verify-user";
import type { LoginActivityDocument } from "@/lib/models";

export const runtime = "nodejs";

/**
 * GET /api/security/login-history
 *
 * Retrieves paginated, chronological login records for the authenticated user.
 * Supports status filtering: all | success | failed.
 * Strictly scopes queries to the verified Firebase UID (or failed attempts
 * explicitly linked to their verified email).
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

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(searchParams.get("limit") || "15", 10)));
    const statusFilter = searchParams.get("status") || "all";

    const db = await getDatabase();

    // Ownership scoping: match user's UID, plus any failed attempts explicitly recorded for their verified email
    const ownerClauses: Record<string, unknown>[] = [{ userId: authUser.uid }];
    if (authUser.email) {
      ownerClauses.push({
        userId: "anonymous",
        status: "failed",
        attemptedEmail: authUser.email.toLowerCase(),
      });
    }

    const query: Record<string, unknown> =
      ownerClauses.length === 1 ? ownerClauses[0] : { $or: ownerClauses };

    if (statusFilter === "success") {
      query.status = "success";
    } else if (statusFilter === "failed") {
      query.status = "failed";
    }

    const skip = (page - 1) * limit;

    const [records, totalCount] = await Promise.all([
      db
        .collection<LoginActivityDocument>("loginActivity")
        .find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      db.collection<LoginActivityDocument>("loginActivity").countDocuments(query),
    ]);

    const formattedRecords = records.map((rec) => ({
      ...rec,
      _id: rec._id?.toString(),
    }));

    return NextResponse.json({
      success: true,
      records: formattedRecords,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
        hasMore: skip + records.length < totalCount,
      },
    });
  } catch (error) {
    console.error("[Login History API] Error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve login history." },
      { status: 500 }
    );
  }
}
