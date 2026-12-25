import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import { detectLanguage } from "@/lib/translation";
import { evaluateCommentContent } from "@/lib/moderation";
import type {
  ChannelDocument,
  CommentDocument,
  CommentEditHistoryEntry,
  PublicComment,
} from "@/lib/models";

export const runtime = "nodejs";

function resolveProfilePicture(pathOrUrl: string | null | undefined): string | null {
  if (!pathOrUrl) return null;
  const trimmed = pathOrUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  const cloudName =
    process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  if (cloudName) {
    return `https://res.cloudinary.com/${cloudName}/image/upload/${trimmed}`;
  }
  return null;
}

function toPublicComment(
  doc: CommentDocument,
  userReaction: "like" | "dislike" | null = null,
  channelId?: string | null
): PublicComment {
  return {
    id: doc._id.toString(),
    videoId: doc.videoId,
    userId: doc.userId,
    channelId: channelId !== undefined ? channelId : (doc.channelId || null),
    username: doc.username,
    profilePicture: resolveProfilePicture(doc.profilePicture),
    text: doc.isDeleted
      ? "[Comment deleted]"
      : doc.moderationStatus === "removed"
      ? "[Comment removed by moderator]"
      : doc.text,
    originalText: doc.originalText || doc.text,
    parentCommentId: doc.parentCommentId ? doc.parentCommentId.toString() : null,
    mentionedUsers: doc.mentionedUsers || [],
    likeCount: Math.max(0, doc.likeCount || 0),
    dislikeCount: Math.max(0, doc.dislikeCount || 0),
    replyCount: Math.max(0, doc.replyCount || 0),
    userReaction,
    version: doc.version || 1,
    detectedLanguage: doc.detectedLanguage || null,
    editHistory: (doc.editHistory || []).map((h) => ({
      version: h.version,
      text: h.text,
      editedAt: h.editedAt.toISOString(),
    })),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    isEdited: Boolean(doc.isEdited),
    isDeleted: Boolean(doc.isDeleted),
    moderationStatus: doc.moderationStatus || "approved",
  };
}

// PATCH /api/comments/[commentId]
// Allows comment author to edit within 15 minutes of creation
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ commentId: string }> }
) {
  try {
    const userId = await verifyUser(request);
    if (!userId) {
      return NextResponse.json(
        { error: "Please sign in to edit your comment." },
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
    const rawText = body?.text;
    const clientVersion = body?.version;

    if (typeof rawText !== "string" || !rawText.trim()) {
      return NextResponse.json(
        { error: "Comment text cannot be empty." },
        { status: 400 }
      );
    }

    const newText = rawText.trim();
    if (newText.length > 1000) {
      return NextResponse.json(
        { error: "Comment exceeds the maximum length of 1,000 characters." },
        { status: 400 }
      );
    }

    // Automated Moderation Check for Edited Content
    const modResult = evaluateCommentContent(newText);
    if (modResult.action === "block") {
      return NextResponse.json(
        { error: modResult.reason, category: modResult.category },
        { status: 400 }
      );
    }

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

    if (comment.isDeleted) {
      return NextResponse.json(
        { error: "Deleted comments cannot be edited." },
        { status: 400 }
      );
    }

    // Authorization: Only the author can edit
    if (comment.userId !== userId) {
      return NextResponse.json(
        { error: "You are not authorized to edit this comment." },
        { status: 403 }
      );
    }

    // 15-minute time limit check enforced on the server
    const fifteenMinutesMs = 15 * 60 * 1000;
    const commentAgeMs = Date.now() - new Date(comment.createdAt).getTime();
    if (commentAgeMs > fifteenMinutesMs) {
      return NextResponse.json(
        { error: "Comments can only be edited within 15 minutes of posting." },
        { status: 403 }
      );
    }

    // Concurrency conflict check using version
    const currentVersion = comment.version || 1;
    if (
      typeof clientVersion === "number" &&
      clientVersion !== currentVersion
    ) {
      return NextResponse.json(
        {
          error:
            "This comment was modified in another session. Please refresh and try again.",
        },
        { status: 409 }
      );
    }

    // Nothing changed
    if (newText === comment.text) {
      return NextResponse.json({
        comment: toPublicComment(comment),
        message: "No changes detected.",
      });
    }

    // Re-detect language for updated text
    let newDetectedLanguage = comment.detectedLanguage || "auto";
    try {
      newDetectedLanguage = await detectLanguage(newText);
    } catch {
      // keep existing
    }

    const now = new Date();
    const historyEntry: CommentEditHistoryEntry = {
      version: currentVersion,
      text: comment.text,
      editedAt: comment.updatedAt || comment.createdAt,
      editorId: userId,
    };

    const nextVersion = currentVersion + 1;
    const originalText = comment.originalText || comment.text;

    // Invalidate cached translations for this comment since content changed
    await db
      .collection("commentTranslations")
      .deleteMany({ commentId: commentObjectId });

    // Update comment with edit history
    await db.collection<CommentDocument>("comments").updateOne(
      { _id: commentObjectId },
      {
        $set: {
          text: newText,
          originalText,
          version: nextVersion,
          detectedLanguage: newDetectedLanguage,
          isEdited: true,
          updatedAt: now,
        },
        $push: {
          editHistory: historyEntry,
        },
      }
    );

    const updatedComment = await db
      .collection<CommentDocument>("comments")
      .findOne({ _id: commentObjectId });

    let channelId = updatedComment?.channelId || null;
    if (updatedComment && !channelId) {
      const authorChannel = await db
        .collection<ChannelDocument>("channels")
        .findOne({ ownerUid: updatedComment.userId });
      if (authorChannel) channelId = authorChannel._id.toString();
    }

    return NextResponse.json({
      success: true,
      comment: updatedComment ? toPublicComment(updatedComment, null, channelId) : null,
    });
  } catch (error) {
    console.error("Edit comment error:", error);
    return NextResponse.json(
      { error: "Could not update comment." },
      { status: 500 }
    );
  }
}

// DELETE /api/comments/[commentId]
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ commentId: string }> }
) {
  try {
    const userId = await verifyUser(request);
    if (!userId) {
      return NextResponse.json(
        { error: "Please sign in to delete a comment." },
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

    // Only the author can delete their comment
    if (comment.userId !== userId) {
      return NextResponse.json(
        { error: "You are not authorized to delete this comment." },
        { status: 403 }
      );
    }

    // Soft deletion: marks isDeleted as true
    await db.collection<CommentDocument>("comments").updateOne(
      { _id: commentObjectId },
      {
        $set: {
          isDeleted: true,
          updatedAt: new Date(),
        },
      }
    );

    // If this was a reply, decrement parent comment's replyCount
    if (comment.parentCommentId) {
      await db.collection<CommentDocument>("comments").updateOne(
        { _id: comment.parentCommentId },
        { $inc: { replyCount: -1 } }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Comment deleted.",
    });
  } catch (error) {
    console.error("Delete comment failed:", error);
    return NextResponse.json(
      { error: "Could not delete comment." },
      { status: 500 }
    );
  }
}
