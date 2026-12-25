import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyModerator } from "@/lib/moderator-auth";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import type {
  CommentDocument,
  CommentReportDocument,
  ModerationAuditLogDocument,
  ModerationStatus,
} from "@/lib/models";

export const runtime = "nodejs";

const VALID_ACTIONS = ["approve", "dismiss", "hide", "restore", "remove"] as const;
type ActionType = (typeof VALID_ACTIONS)[number];

export async function POST(
  request: Request,
  { params }: { params: Promise<{ commentId: string }> }
) {
  try {
    const moderator = await verifyModerator(request);
    if (!moderator) {
      return NextResponse.json(
        { error: "Access denied. Moderator privileges are required." },
        { status: 403 }
      );
    }

    const { commentId } = await params;
    if (!ObjectId.isValid(commentId)) {
      return NextResponse.json(
        { error: "Invalid comment ID." },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => null);
    const action = body?.action as ActionType;
    const rawReason = body?.reason;

    if (!action || !VALID_ACTIONS.includes(action)) {
      return NextResponse.json(
        {
          error:
            "Invalid action. Permitted actions: approve, dismiss, hide, restore, remove.",
        },
        { status: 400 }
      );
    }

    const reason =
      typeof rawReason === "string" && rawReason.trim()
        ? rawReason.trim().slice(0, 500)
        : `Moderator ${action} action`;

    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const commentObjectId = new ObjectId(commentId);

    const comment = await db
      .collection<CommentDocument>("comments")
      .findOne({ _id: commentObjectId });

    if (!comment) {
      return NextResponse.json(
        { error: "Comment not found." },
        { status: 404 }
      );
    }

    if (
      !moderator.isGlobalModerator &&
      !moderator.ownedVideoIds.includes(comment.videoId)
    ) {
      return NextResponse.json(
        { error: "Access denied. You can only moderate comments on your own videos." },
        { status: 403 }
      );
    }

    const previousStatus = comment.moderationStatus || "approved";
    let newStatus: ModerationStatus = "approved";
    let isDeleted = comment.isDeleted;

    switch (action) {
      case "approve":
        newStatus = "approved";
        break;
      case "dismiss":
        newStatus = "approved";
        break;
      case "hide":
        newStatus = "hidden";
        break;
      case "restore":
        newStatus = "approved";
        isDeleted = false;
        break;
      case "remove":
        newStatus = "removed";
        break;
    }

    const now = new Date();

    // 1. Update Comment Status
    await db.collection<CommentDocument>("comments").updateOne(
      { _id: commentObjectId },
      {
        $set: {
          moderationStatus: newStatus,
          isDeleted,
          updatedAt: now,
        },
      }
    );

    // 2. Update Associated Reports
    const reportReviewStatus = action === "dismiss" ? "dismissed" : "reviewed";
    await db.collection<CommentReportDocument>("commentReports").updateMany(
      { commentId: commentObjectId },
      {
        $set: {
          status: reportReviewStatus,
          reviewedBy: moderator.uid,
          reviewedAt: now,
          updatedAt: now,
        },
      }
    );

    // 3. Write Permanent Moderation Audit Log
    const auditLog: ModerationAuditLogDocument = {
      _id: new ObjectId(),
      commentId: commentObjectId,
      videoId: comment.videoId,
      moderatorId: moderator.uid,
      moderatorName: moderator.name || moderator.email || "Moderator",
      action,
      previousStatus,
      newStatus,
      reason,
      createdAt: now,
    };

    await db
      .collection<ModerationAuditLogDocument>("moderationAuditLogs")
      .insertOne(auditLog);

    return NextResponse.json({
      success: true,
      commentId,
      action,
      previousStatus,
      newStatus,
      message: `Comment has been successfully marked as ${newStatus}.`,
    });
  } catch (error) {
    console.error("Moderation action error:", error);
    return NextResponse.json(
      { error: "Failed to perform moderation action." },
      { status: 500 }
    );
  }
}

