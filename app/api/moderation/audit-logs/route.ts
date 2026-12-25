import { NextResponse } from "next/server";
import { verifyModerator } from "@/lib/moderator-auth";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import type { ModerationAuditLogDocument } from "@/lib/models";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const moderator = await verifyModerator(request);
    if (!moderator) {
      return NextResponse.json(
        { error: "Access denied. Moderator privileges are required." },
        { status: 403 }
      );
    }

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const url = new URL(request.url);

    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "20", 10)));
    const skip = (page - 1) * limit;

    const scopeFilter: Record<string, unknown> = moderator.isGlobalModerator
      ? {}
      : { videoId: { $in: moderator.ownedVideoIds } };

    const [logs, totalLogs] = await Promise.all([
      db
        .collection<ModerationAuditLogDocument>("moderationAuditLogs")
        .find(scopeFilter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      db.collection<ModerationAuditLogDocument>("moderationAuditLogs").countDocuments(scopeFilter),
    ]);

    return NextResponse.json({
      logs: logs.map((l) => ({
        id: l._id.toString(),
        commentId: l.commentId.toString(),
        videoId: l.videoId || null,
        moderatorId: l.moderatorId,
        moderatorName: l.moderatorName || "Moderator",
        action: l.action,
        previousStatus: l.previousStatus,
        newStatus: l.newStatus,
        reason: l.reason,
        createdAt: l.createdAt.toISOString(),
      })),
      page,
      totalPages: Math.ceil(totalLogs / limit) || 1,
      totalLogs,
    });
  } catch (error) {
    console.error("Fetch audit logs error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve moderation audit logs." },
      { status: 500 }
    );
  }
}

