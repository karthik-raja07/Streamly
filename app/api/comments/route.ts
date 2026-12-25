import { NextResponse } from "next/server";
import { Filter, ObjectId } from "mongodb";
import { verifyAuthUser, verifyUser } from "@/lib/verify-user";
import { ensureDatabaseIndexes, getDatabase } from "@/lib/database";
import { detectLanguage } from "@/lib/translation";
import { evaluateCommentContent } from "@/lib/moderation";
import {
  checkCommentRateLimit,
  recordCommentPost,
  checkDuplicateComment,
} from "@/lib/rate-limiter";
import { verifyCaptchaResponse } from "@/lib/captcha";
import type {
  ChannelDocument,
  CommentDocument,
  CommentReactionDocument,
  MentionedUser,
  ModerationStatus,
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

// GET /api/comments?videoId=...&sortBy=top|newest|oldest|liked&page=1&limit=20&parentCommentId=...
export async function GET(request: Request) {
  try {
    await ensureDatabaseIndexes();
    const db = await getDatabase();
    const url = new URL(request.url);

    const videoId = url.searchParams.get("videoId")?.trim();
    const parentCommentId = url.searchParams.get("parentCommentId")?.trim();
    const rawSort = url.searchParams.get("sortBy")?.toLowerCase().trim();
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "20", 10)));
    const skip = (page - 1) * limit;

    // Optional user verification to populate userReaction
    const currentUserId = await verifyUser(request);

    // Case 1: Fetching replies for a specific parent comment
    if (parentCommentId) {
      if (!ObjectId.isValid(parentCommentId)) {
        return NextResponse.json(
          { error: "Invalid parent comment ID." },
          { status: 400 }
        );
      }

      const parentObjectId = new ObjectId(parentCommentId);

      // Replies are always sorted chronologically (oldest first)
      const visibleRepliesModerationOr: Filter<CommentDocument>[] = [
        { moderationStatus: "approved" },
        { moderationStatus: { $exists: false } },
        ...(currentUserId
          ? [
              {
                userId: currentUserId,
                moderationStatus: { $in: ["pending", "flagged"] as ModerationStatus[] },
              },
            ]
          : []),
        { moderationStatus: "removed", replyCount: { $gt: 0 } },
      ];

      const replies = await db
        .collection<CommentDocument>("comments")
        .find({
          parentCommentId: parentObjectId,
          $and: [
            {
              $or: [
                { isDeleted: { $ne: true } },
                { isDeleted: true, replyCount: { $gt: 0 } },
              ],
            },
            {
              $or: visibleRepliesModerationOr,
            },
          ],
        })
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(limit + 1)
        .toArray();

      const hasMore = replies.length > limit;
      const returnedReplies = hasMore ? replies.slice(0, limit) : replies;

      // Populate user reaction if user is signed in
      const userReactionMap = new Map<string, "like" | "dislike">();
      if (currentUserId && returnedReplies.length > 0) {
        const commentIds = returnedReplies.map((r) => r._id);
        const reactions = await db
          .collection<CommentReactionDocument>("commentReactions")
          .find({
            commentId: { $in: commentIds },
            userId: currentUserId,
          })
          .toArray();

        reactions.forEach((r) => {
          userReactionMap.set(r.commentId.toString(), r.reaction);
        });
      }

      // Populate channel IDs for replies
      const replyUserIds = Array.from(new Set(returnedReplies.map((r) => r.userId)));
      const replyChannels = await db
        .collection<ChannelDocument>("channels")
        .find({ ownerUid: { $in: replyUserIds } })
        .toArray();
      const replyChannelMap = new Map<string, string>();
      for (const ch of replyChannels) {
        replyChannelMap.set(ch.ownerUid, ch._id.toString());
      }

      return NextResponse.json({
        replies: returnedReplies.map((r) =>
          toPublicComment(
            r,
            userReactionMap.get(r._id.toString()) || null,
            replyChannelMap.get(r.userId) || r.channelId || null
          )
        ),
        hasMore,
        page,
      });
    }

    // Case 2: Fetching top-level comments for a video
    if (!videoId) {
      return NextResponse.json(
        { error: "A valid videoId is required." },
        { status: 400 }
      );
    }

    const visibleTopLevelModerationOr: Filter<CommentDocument>[] = [
      { moderationStatus: "approved" },
      { moderationStatus: { $exists: false } },
      ...(currentUserId
        ? [
            {
              userId: currentUserId,
              moderationStatus: { $in: ["pending", "flagged"] as ModerationStatus[] },
            },
          ]
        : []),
      { moderationStatus: "removed", replyCount: { $gt: 0 } },
    ];

    const filter: Filter<CommentDocument> = {
      videoId,
      parentCommentId: null,
      $and: [
        {
          $or: [
            { isDeleted: { $ne: true } },
            { isDeleted: true, replyCount: { $gt: 0 } },
          ],
        },
        {
          $or: visibleTopLevelModerationOr,
        },
      ],
    };

    // 4 Advanced Sorting Options:
    // 1. "top": Most relevant (likes + discussion engagement + recency)
    // 2. "newest": Newest first
    // 3. "oldest": Oldest first
    // 4. "liked": Most liked first
    let sortSpec: Record<string, 1 | -1>;
    switch (rawSort) {
      case "newest":
        sortSpec = { createdAt: -1 };
        break;
      case "oldest":
        sortSpec = { createdAt: 1 };
        break;
      case "liked":
        sortSpec = { likeCount: -1, createdAt: -1 };
        break;
      case "top":
      default:
        sortSpec = { likeCount: -1, replyCount: -1, createdAt: -1 };
        break;
    }

    const [comments, totalComments] = await Promise.all([
      db
        .collection<CommentDocument>("comments")
        .find(filter)
        .sort(sortSpec)
        .skip(skip)
        .limit(limit + 1)
        .toArray(),
      db.collection<CommentDocument>("comments").countDocuments(filter),
    ]);

    const hasMore = comments.length > limit;
    const returnedComments = hasMore ? comments.slice(0, limit) : comments;

    // Populate user reactions
    const userReactionMap = new Map<string, "like" | "dislike">();
    if (currentUserId && returnedComments.length > 0) {
      const commentIds = returnedComments.map((c) => c._id);
      const reactions = await db
        .collection<CommentReactionDocument>("commentReactions")
        .find({
          commentId: { $in: commentIds },
          userId: currentUserId,
        })
        .toArray();

      reactions.forEach((r) => {
        userReactionMap.set(r.commentId.toString(), r.reaction);
      });
    }

    // Populate channel IDs for comments
    const commentUserIds = Array.from(new Set(returnedComments.map((c) => c.userId)));
    const commentChannels = await db
      .collection<ChannelDocument>("channels")
      .find({ ownerUid: { $in: commentUserIds } })
      .toArray();
    const commentChannelMap = new Map<string, string>();
    for (const ch of commentChannels) {
      commentChannelMap.set(ch.ownerUid, ch._id.toString());
    }

    return NextResponse.json({
      comments: returnedComments.map((c) =>
        toPublicComment(
          c,
          userReactionMap.get(c._id.toString()) || null,
          commentChannelMap.get(c.userId) || c.channelId || null
        )
      ),
      totalComments,
      hasMore,
      page,
    });
  } catch (error) {
    console.error("Fetch comments failed:", error);
    return NextResponse.json(
      { error: "Could not load comments." },
      { status: 500 }
    );
  }
}

// POST /api/comments
export async function POST(request: Request) {
  try {
    const authUser = await verifyAuthUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Please sign in to post a comment." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const rawVideoId = body?.videoId;
    const rawText = body?.text;
    const rawParentCommentId = body?.parentCommentId;

    if (!rawVideoId) {
      return NextResponse.json(
        { error: "A valid videoId is required." },
        { status: 400 }
      );
    }

    const videoId = String(rawVideoId).trim();

    if (typeof rawText !== "string") {
      return NextResponse.json(
        { error: "Comment text must be a string." },
        { status: 400 }
      );
    }

    const text = rawText.trim();
    if (text.length < 1) {
      return NextResponse.json(
        { error: "Comment cannot be empty." },
        { status: 400 }
      );
    }

    if (text.length > 1000) {
      return NextResponse.json(
        { error: "Comment exceeds the maximum length of 1,000 characters." },
        { status: 400 }
      );
    }

    await ensureDatabaseIndexes();
    const db = await getDatabase();

    const captchaToken = body?.captchaToken;
    const captchaSolution = body?.captchaSolution;

    // 1. Verify CAPTCHA if provided
    let captchaVerified = false;
    if (captchaToken) {
      const captchaResult = await verifyCaptchaResponse(
        captchaToken,
        captchaSolution
      );
      if (captchaResult.success) {
        captchaVerified = true;
      } else {
        return NextResponse.json(
          {
            error: captchaResult.error || "Security verification failed.",
            requiresCaptcha: true,
          },
          { status: 400 }
        );
      }
    }

    // 2. Server-side Rate Limiting & Cooldown Protection
    const rateCheck = await checkCommentRateLimit(authUser.uid, captchaVerified);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: rateCheck.reason,
          requiresCaptcha: rateCheck.requiresCaptcha,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        },
        { status: 429 }
      );
    }

    // 3. Duplicate Comment Check
    const dupCheck = await checkDuplicateComment(authUser.uid, videoId, text);
    if (dupCheck.isDuplicate) {
      return NextResponse.json({ error: dupCheck.reason }, { status: 400 });
    }

    // 4. Content Security & Automated Moderation
    const modResult = evaluateCommentContent(text);
    if (modResult.action === "block") {
      return NextResponse.json(
        {
          error: modResult.reason,
          category: modResult.category,
        },
        { status: 400 }
      );
    }

    const moderationStatus: ModerationStatus = modResult.moderationStatus;

    // Validate parent comment if this is a reply
    let parentObjectId: ObjectId | null = null;
    if (rawParentCommentId) {
      if (typeof rawParentCommentId !== "string" || !ObjectId.isValid(rawParentCommentId)) {
        return NextResponse.json(
          { error: "Invalid parent comment ID." },
          { status: 400 }
        );
      }

      parentObjectId = new ObjectId(rawParentCommentId);
      const parentComment = await db
        .collection<CommentDocument>("comments")
        .findOne({ _id: parentObjectId });

      if (!parentComment) {
        return NextResponse.json(
          { error: "Parent comment not found." },
          { status: 404 }
        );
      }

      if (parentComment.videoId !== videoId) {
        return NextResponse.json(
          { error: "Parent comment belongs to a different video." },
          { status: 400 }
        );
      }
    }

    // Retrieve verified author profile from channels or Firebase auth
    let username = authUser.name || authUser.email?.split("@")[0] || "User";
    let profilePicture: string | null = resolveProfilePicture(authUser.picture);

    const userChannel = await db
      .collection("channels")
      .findOne({ ownerUid: authUser.uid });

    const channelId = userChannel ? userChannel._id.toString() : null;
    if (userChannel) {
      if (userChannel.channelName) username = userChannel.channelName;
      if (userChannel.profileImagePath) {
        profilePicture = resolveProfilePicture(userChannel.profileImagePath);
      }
    }

    // Validate and extract mentions safely
    const mentionRegex = /@([a-zA-Z0-9_\-\.]+)/g;
    const mentionedUsernames = new Set<string>();
    let match: RegExpExecArray | null;

    while ((match = mentionRegex.exec(text)) !== null) {
      mentionedUsernames.add(match[1]);
    }

    const mentionedUsers: MentionedUser[] = [];
    if (mentionedUsernames.size > 0) {
      const matchedChannels = await db
        .collection("channels")
        .find({
          channelName: {
            $in: Array.from(mentionedUsernames).map(
              (name) =>
                new RegExp(
                  `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
                  "i"
                )
            ),
          },
        })
        .limit(10)
        .toArray();

      for (const ch of matchedChannels) {
        mentionedUsers.push({
          userId: ch.ownerUid,
          username: ch.channelName,
        });
      }

      // Also allow any mentioned usernames that might be commenters
      for (const name of mentionedUsernames) {
        if (!mentionedUsers.some((u) => u.username.toLowerCase() === name.toLowerCase())) {
          mentionedUsers.push({ username: name });
        }
      }
    }

    // Automatically detect language of the comment
    let detectedLanguage = "auto";
    try {
      detectedLanguage = await detectLanguage(text);
    } catch {
      detectedLanguage = "auto";
    }

    const now = new Date();
    const commentDoc: CommentDocument = {
      _id: new ObjectId(),
      videoId,
      userId: authUser.uid,
      channelId: channelId || undefined,
      username,
      profilePicture,
      text,
      originalText: text,
      parentCommentId: parentObjectId,
      mentionedUsers,
      likeCount: 0,
      dislikeCount: 0,
      replyCount: 0,
      version: 1,
      detectedLanguage,
      editHistory: [],
      createdAt: now,
      updatedAt: now,
      isEdited: false,
      isDeleted: false,
      moderationStatus,
      reportCount: 0,
    };

    await db.collection<CommentDocument>("comments").insertOne(commentDoc);

    // If this is a reply, increment parent comment's reply count
    if (parentObjectId) {
      await db
        .collection<CommentDocument>("comments")
        .updateOne({ _id: parentObjectId }, { $inc: { replyCount: 1 } });
    }

    // Record user posting activity for rate limiting
    await recordCommentPost(authUser.uid, captchaVerified);

    return NextResponse.json(
      {
        comment: toPublicComment(commentDoc, null, channelId),
        pendingModeration: moderationStatus === "pending",
        message:
          moderationStatus === "pending"
            ? modResult.reason ||
              "Your comment has been submitted and is pending review before appearing publicly."
            : undefined,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Create comment failed:", error);
    return NextResponse.json(
      { error: "Could not post your comment." },
      { status: 500 }
    );
  }
}

