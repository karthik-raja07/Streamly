import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { getDatabase } from "@/lib/database";
import { isValidLanguageCode, translateText } from "@/lib/translation";
import type { CommentDocument, CommentTranslationDocument } from "@/lib/models";

export const runtime = "nodejs";

// POST /api/comments/[commentId]/translate
// Translates a comment into the target language with MongoDB caching
export async function POST(
  request: Request,
  { params }: { params: Promise<{ commentId: string }> }
) {
  try {
    const { commentId } = await params;
    if (!commentId || !ObjectId.isValid(commentId)) {
      return NextResponse.json(
        { error: "Invalid comment ID." },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => null);
    const rawTarget = body?.targetLanguage;

    if (typeof rawTarget !== "string" || !rawTarget.trim()) {
      return NextResponse.json(
        { error: "A target language code is required." },
        { status: 400 }
      );
    }

    const targetLanguage = rawTarget.toLowerCase().trim();
    if (!isValidLanguageCode(targetLanguage)) {
      return NextResponse.json(
        { error: `Language '${targetLanguage}' is not currently supported.` },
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
        { error: "Deleted comments cannot be translated." },
        { status: 400 }
      );
    }

    if (!comment.text || !comment.text.trim()) {
      return NextResponse.json(
        { error: "Empty comments cannot be translated." },
        { status: 400 }
      );
    }

    const commentVersion = comment.version || 1;

    // 1. Check MongoDB cache first
    const cached = await db
      .collection<CommentTranslationDocument>("commentTranslations")
      .findOne({
        commentId: commentObjectId,
        targetLanguage,
        version: commentVersion,
      });

    if (cached) {
      return NextResponse.json({
        translatedText: cached.translatedText,
        sourceLanguage: cached.sourceLanguage,
        targetLanguage: cached.targetLanguage,
        fromCache: true,
      });
    }

    // 2. Cache miss: invoke translation provider abstraction
    const translationResult = await translateText(comment.text, targetLanguage);

    // 3. Cache the translation in MongoDB
    const now = new Date();
    await db
      .collection<CommentTranslationDocument>("commentTranslations")
      .updateOne(
        {
          commentId: commentObjectId,
          targetLanguage,
          version: commentVersion,
        },
        {
          $set: {
            sourceLanguage: translationResult.detectedSourceLanguage,
            translatedText: translationResult.translatedText,
            updatedAt: now,
          },
          $setOnInsert: {
            commentId: commentObjectId,
            targetLanguage,
            version: commentVersion,
            createdAt: now,
          },
        },
        { upsert: true }
      );

    // Update detectedLanguage on the comment document if not already recorded
    if (!comment.detectedLanguage && translationResult.detectedSourceLanguage) {
      await db.collection<CommentDocument>("comments").updateOne(
        { _id: commentObjectId },
        { $set: { detectedLanguage: translationResult.detectedSourceLanguage } }
      );
    }

    return NextResponse.json({
      translatedText: translationResult.translatedText,
      sourceLanguage: translationResult.detectedSourceLanguage,
      targetLanguage,
      fromCache: false,
    });
  } catch (error) {
    console.error("Translation request failed:", error);
    const message =
      error instanceof Error
        ? error.message
        : "Could not translate comment. Please try again later.";
    const status = message.includes("Unsupported target language") ? 400 : 503;
    return NextResponse.json({ error: message }, { status });
  }
}

