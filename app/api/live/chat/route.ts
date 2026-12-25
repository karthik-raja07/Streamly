import { NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyUser } from "@/lib/verify-user";
import { getDatabase } from "@/lib/database";
import { adminAuth } from "@/lib/firebase-admin";
import type { LiveMessageDocument } from "@/lib/models";

export const runtime = "nodejs";

// GET /api/live/chat?streamId=...
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const streamId = url.searchParams.get("streamId");

    if (!streamId) {
      return NextResponse.json({ messages: [] });
    }

    const db = await getDatabase();
    const messages = await db
      .collection<LiveMessageDocument>("liveMessages")
      .find({ streamId })
      .sort({ createdAt: 1 })
      .limit(100)
      .toArray();

    return NextResponse.json({
      messages: messages.map((m) => ({
        id: m._id.toString(),
        userId: m.userId,
        userName: m.userName,
        userPhoto: m.userPhoto || null,
        message: m.message,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("Fetch live chat error:", error);
    return NextResponse.json({ messages: [] });
  }
}

// POST /api/live/chat
export async function POST(request: Request) {
  try {
    const uid = await verifyUser(request);
    if (!uid) {
      return NextResponse.json(
        { error: "Please sign in to chat." },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { streamId, message } = body;

    if (!streamId || typeof message !== "string" || !message.trim()) {
      return NextResponse.json(
        { error: "Message cannot be empty." },
        { status: 400 }
      );
    }

    let userName = "Viewer";
    let userPhoto: string | null = null;

    try {
      const userRecord = await adminAuth.getUser(uid);
      if (userRecord.displayName) userName = userRecord.displayName;
      if (userRecord.photoURL) userPhoto = userRecord.photoURL;
    } catch {
      // fallback
    }

    const db = await getDatabase();
    const messageDoc: LiveMessageDocument = {
      _id: new ObjectId(),
      streamId: String(streamId),
      userId: uid,
      userName,
      userPhoto,
      message: message.trim().slice(0, 300),
      createdAt: new Date(),
    };

    await db.collection<LiveMessageDocument>("liveMessages").insertOne(messageDoc);

    return NextResponse.json({
      success: true,
      message: {
        id: messageDoc._id.toString(),
        userId: messageDoc.userId,
        userName: messageDoc.userName,
        userPhoto: messageDoc.userPhoto || null,
        message: messageDoc.message,
        createdAt: messageDoc.createdAt.toISOString(),
      },
    });
  } catch (error) {
    console.error("Post live chat error:", error);
    return NextResponse.json(
      { error: "Could not send message." },
      { status: 500 }
    );
  }
}

