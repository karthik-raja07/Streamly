import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyAuthUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import type {
  CommentDocument,
  CommentReportDocument,
  ReportReason,
} from "@/lib/models";
import { REPORT_REASONS } from "@/components/comments/types";

export const runtime = "nodejs";

const VALID_REASONS = new Set<string>(REPORT_REASONS.map((r) => r.value));

export async function POST(
  request: Request,
  { params }: { params: Promise<{ commentId: string }> }
) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Please sign in to report comments." },
        { status: 401 }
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
    const reason = body?.reason as ReportReason;
    const rawExplanation = body?.explanation;

    if (!reason || !VALID_REASONS.has(reason)) {
      return NextResponse.json(
        { error: "Please select a valid report reason from the options." },
        { status: 400 }
      );
    }

    const explanation =
      typeof rawExplanation === "string"
        ? rawExplanation.trim().slice(0, 500)
        : "";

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

    // Authors cannot report their own comments
    if (comment.userId === authUser.uid) {
      return NextResponse.json(
        { error: "You cannot report your own comment." },
        { status: 400 }
      );
    }

    // Prevent duplicate reports by the same user for this comment
    const existingReport = await db
      .collection<CommentReportDocument>("commentReports")
      .findOne({
        commentId: commentObjectId,
        reporterId: authUser.uid,
      });

    if (existingReport) {
      return NextResponse.json(
        {
          error:
            "You have already reported this comment. Our moderation team is reviewing it.",
        },
        { status: 409 }
      );
    }

    const reasonOption = REPORT_REASONS.find((r) => r.value === reason);
    const reasonLabel = reasonOption?.label || reason;
    const now = new Date();

    const reportDoc: CommentReportDocument = {
      _id: new ObjectId(),
      commentId: commentObjectId,
      videoId: comment.videoId,
      reporterId: authUser.uid,
      reason,
      reasonLabel,
      explanation: explanation || undefined,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };

    // Save report document
    await db.collection<CommentReportDocument>("commentReports").insertOne(reportDoc);

    // Update comment flag & report count atomically without deleting the comment
    const newStatus =
      comment.moderationStatus === "removed"
        ? "removed"
        : comment.moderationStatus === "hidden"
        ? "hidden"
        : "flagged";

    await db.collection<CommentDocument>("comments").updateOne(
      { _id: commentObjectId },
      {
        $inc: { reportCount: 1 },
        $set: {
          moderationStatus: newStatus,
          updatedAt: now,
        },
      }
    );

    return NextResponse.json(
      {
        success: true,
        message:
          "Thank you for reporting. This comment has been flagged for administrator review.",
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Report comment error:", error);
    return NextResponse.json(
      { error: "Failed to submit comment report. Please try again." },
      { status: 500 }
    );
  }
}

