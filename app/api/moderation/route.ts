import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyModerator } from "@/lib/moderator-auth";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import type {
  CommentDocument,
  CommentReportDocument,
  ModerationStatus,
  VideoDocument,
} from "@/lib/models";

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

    const filterStatus = (url.searchParams.get("status") || "all").toLowerCase();
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "15", 10)));
    const skip = (page - 1) * limit;

    const scopeVideoFilter: Record<string, unknown> = moderator.isGlobalModerator
      ? {}
      : { videoId: { $in: moderator.ownedVideoIds } };

    // 1. Gather Overview Metrics (scoped to moderator permissions)
    const [
      totalReports,
      pendingReports,
      reviewedReports,
      flaggedComments,
      removedComments,
      hiddenComments,
    ] = await Promise.all([
      db.collection<CommentReportDocument>("commentReports").countDocuments(scopeVideoFilter),
      db
        .collection<CommentReportDocument>("commentReports")
        .countDocuments({ ...scopeVideoFilter, status: "pending" }),
      db
        .collection<CommentReportDocument>("commentReports")
        .countDocuments({ ...scopeVideoFilter, status: { $in: ["reviewed", "dismissed"] } }),
      db
        .collection<CommentDocument>("comments")
        .countDocuments({ ...scopeVideoFilter, moderationStatus: "flagged" }),
      db
        .collection<CommentDocument>("comments")
        .countDocuments({ ...scopeVideoFilter, moderationStatus: "removed" }),
      db
        .collection<CommentDocument>("comments")
        .countDocuments({ ...scopeVideoFilter, moderationStatus: "hidden" }),
    ]);

    // 2. Query filter for reported / flagged comments
    const query: Record<string, unknown> = { ...scopeVideoFilter };

    if (filterStatus === "pending") {
      // Find comment IDs with pending reports OR pending moderation status
      const pendingReportCommentIds = await db
        .collection<CommentReportDocument>("commentReports")
        .distinct("commentId", { ...scopeVideoFilter, status: "pending" });

      query.$or = [
        { _id: { $in: pendingReportCommentIds } },
        { moderationStatus: { $in: ["pending", "flagged"] } },
      ];
    } else if (filterStatus === "flagged") {
      query.moderationStatus = "flagged";
    } else if (filterStatus === "removed") {
      query.moderationStatus = "removed";
    } else if (filterStatus === "hidden") {
      query.moderationStatus = "hidden";
    } else if (filterStatus === "approved") {
      query.moderationStatus = "approved";
    } else {
      // "all" - Comments with reports OR with non-standard moderation status
      const reportedCommentIds = await db
        .collection<CommentReportDocument>("commentReports")
        .distinct("commentId", scopeVideoFilter);

      query.$or = [
        { _id: { $in: reportedCommentIds } },
        { moderationStatus: { $in: ["pending", "flagged", "hidden", "removed"] } },
        { reportCount: { $gt: 0 } },
      ];
    }

    const [comments, totalMatching] = await Promise.all([
      db
        .collection<CommentDocument>("comments")
        .find(query)
        .sort({ updatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      db.collection<CommentDocument>("comments").countDocuments(query),
    ]);

    // 3. Populate Associated Reports & Video Titles for each comment
    const commentIds = comments.map((c) => c._id);
    const videoIds = Array.from(new Set(comments.map((c) => c.videoId).filter(Boolean)));

    const [reportsList, videosList] = await Promise.all([
      db
        .collection<CommentReportDocument>("commentReports")
        .find({ commentId: { $in: commentIds } })
        .sort({ createdAt: -1 })
        .toArray(),
      db
        .collection<VideoDocument>("videos")
        .find({
          $or: [
            { _id: { $in: videoIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id)) } },
            { storagePath: { $in: videoIds } },
          ],
        })
        .toArray(),
    ]);

    const reportsMap = new Map<string, CommentReportDocument[]>();
    for (const r of reportsList) {
      const key = r.commentId.toString();
      const existing = reportsMap.get(key) || [];
      existing.push(r);
      reportsMap.set(key, existing);
    }

    const videoTitleMap = new Map<string, string>();
    for (const v of videosList) {
      videoTitleMap.set(v._id.toString(), v.title);
    }

    const items = comments.map((c) => {
      const idStr = c._id.toString();
      const associatedReports = reportsMap.get(idStr) || [];

      // Consolidate reasons
      const reasons = Array.from(
        new Set(associatedReports.map((r) => r.reasonLabel || r.reason))
      );

      return {
        id: idStr,
        text: c.text,
        originalText: c.originalText,
        userId: c.userId,
        username: c.username,
        profilePicture: c.profilePicture,
        videoId: c.videoId,
        videoTitle: videoTitleMap.get(c.videoId) || `Video #${c.videoId}`,
        parentCommentId: c.parentCommentId?.toString() || null,
        likeCount: c.likeCount || 0,
        replyCount: c.replyCount || 0,
        reportCount: Math.max(c.reportCount || 0, associatedReports.length),
        moderationStatus: (c.moderationStatus || "approved") as ModerationStatus,
        isEdited: Boolean(c.isEdited),
        isDeleted: Boolean(c.isDeleted),
        editHistory: (c.editHistory || []).map((h) => ({
          version: h.version,
          text: h.text,
          editedAt: h.editedAt.toISOString(),
          editorId: h.editorId,
        })),
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
        reasons,
        reports: associatedReports.map((r) => ({
          id: r._id.toString(),
          reason: r.reason,
          reasonLabel: r.reasonLabel,
          explanation: r.explanation || null,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    });

    return NextResponse.json({
      metrics: {
        totalReports,
        pendingReports,
        reviewedReports,
        flaggedComments,
        removedComments,
        hiddenComments,
      },
      items,
      page,
      totalPages: Math.ceil(totalMatching / limit) || 1,
      totalCount: totalMatching,
    });
  } catch (error) {
    console.error("Moderation list error:", error);
    return NextResponse.json(
      { error: "Failed to retrieve moderation dashboard data." },
      { status: 500 }
    );
  }
}

