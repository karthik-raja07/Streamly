import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import type {
  CommentDocument,
  CommentReactionDocument,
  CommentReactionType,
} from "@/lib/models";

export const runtime = "nodejs";

// POST /api/comments/[commentId]/reactions
// Body: { reaction: "like" | "dislike" | null }
export async function POST(
  request: Request,
  { params }: { params: Promise<{ commentId: string }> }
) {
  try {
    const userId = await verifyUser(request);
    if (!userId) {
      return NextResponse.json(
        { error: "Please sign in to react to comments." },
        { status: 401 }
      );
    }

    const { commentId } = await params;
    if (!commentId || !ObjectId.isValid(commentId)) {
      return NextResponse.json(
        { error: "Invalid comment ID." },
        { status: 400 }
      );
    }

    const body = await request.json();
    const requestedReaction = body?.reaction;

    if (
      requestedReaction !== null &&
      requestedReaction !== "like" &&
      requestedReaction !== "dislike"
    ) {
      return NextResponse.json(
        { error: "Invalid reaction value. Must be 'like', 'dislike', or null." },
        { status: 400 }
      );
    }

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

    const reactionsColl = db.collection<CommentReactionDocument>("commentReactions");
    const existingReaction = await reactionsColl.findOne({
      commentId: commentObjectId,
      userId,
    });

    const currentReaction: CommentReactionType | null =
      existingReaction?.reaction || null;

    // Determine final reaction target:
    // If user clicked the same reaction they already had, it toggles off (becomes null).
    let targetReaction: CommentReactionType | null = null;
    if (requestedReaction !== null) {
      targetReaction = requestedReaction === currentReaction ? null : requestedReaction;
    }

    let likeDelta = 0;
    let dislikeDelta = 0;

    // Calculate count deltas based on state transition
    if (currentReaction === "like") {
      if (targetReaction === null) {
        likeDelta = -1;
      } else if (targetReaction === "dislike") {
        likeDelta = -1;
        dislikeDelta = 1;
      }
    } else if (currentReaction === "dislike") {
      if (targetReaction === null) {
        dislikeDelta = -1;
      } else if (targetReaction === "like") {
        dislikeDelta = -1;
        likeDelta = 1;
      }
    } else {
      // currentReaction was null
      if (targetReaction === "like") {
        likeDelta = 1;
      } else if (targetReaction === "dislike") {
        dislikeDelta = 1;
      }
    }

    // Apply DB updates to reactions collection
    if (targetReaction === null) {
      await reactionsColl.deleteOne({
        commentId: commentObjectId,
        userId,
      });
    } else {
      await reactionsColl.updateOne(
        { commentId: commentObjectId, userId },
        {
          $set: {
            reaction: targetReaction,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    // Apply count deltas to the comment document
    const incUpdate: Record<string, number> = {};
    if (likeDelta !== 0) incUpdate.likeCount = likeDelta;
    if (dislikeDelta !== 0) incUpdate.dislikeCount = dislikeDelta;

    if (Object.keys(incUpdate).length > 0) {
      await db
        .collection<CommentDocument>("comments")
        .updateOne({ _id: commentObjectId }, { $inc: incUpdate });
    }

    // Fetch fresh comment document to return exact counts
    const updatedComment = await db
      .collection<CommentDocument>("comments")
      .findOne({ _id: commentObjectId });

    const finalLikes = Math.max(0, updatedComment?.likeCount || 0);
    const finalDislikes = Math.max(0, updatedComment?.dislikeCount || 0);

    return NextResponse.json({
      likeCount: finalLikes,
      dislikeCount: finalDislikes,
      userReaction: targetReaction,
    });
  } catch (error) {
    console.error("Comment reaction failed:", error);
    return NextResponse.json(
      { error: "Could not process reaction." },
      { status: 500 }
    );
  }
}

